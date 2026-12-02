#!/usr/bin/env node
// Regenerates MERGE-FLOW.md: the order in which open PRs should merge into main,
// built from GitHub (gh) and git. Run with `pnpm merge-flow`.
// `--hook` mode is for Claude Code hooks: it reads the hook JSON from stdin and
// only regenerates after `gh pr ...` or `git push` commands (or on session start).

import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "MERGE-FLOW.md");
const MAIN = "main";
const HISTORY_LIMIT = 20;

const sh = (cmd, args) =>
  execFileSync(cmd, args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const lines = (s) => (s ? s.split("\n").filter(Boolean) : []);
const ref = (b) => `origin/${b}`;

function shouldRunFromHook() {
  let input = {};
  try {
    input = JSON.parse(readFileSync(0, "utf8") || "{}");
  } catch {
    return true;
  }
  if (input.hook_event_name !== "PostToolUse") return true;
  const cmd = input.tool_input?.command ?? "";
  return /\bgh\s+pr\b|\bgit\s+push\b/.test(cmd);
}

function collect() {
  sh("git", ["fetch", "--quiet", "--prune", "origin"]);

  const prs = JSON.parse(
    sh("gh", ["pr", "list", "--state", "open", "--limit", "100",
      "--json", "number,title,headRefName,baseRefName,mergeable,isDraft,url"]),
  ).sort((a, b) => a.number - b.number);

  const mergedHeads = new Set(
    JSON.parse(sh("gh", ["pr", "list", "--state", "merged", "--limit", "200", "--json", "headRefName"]))
      .map((p) => p.headRefName),
  );

  const remote = lines(sh("git", ["for-each-ref", "--format=%(refname:lstrip=3)", "refs/remotes/origin"]))
    .filter((b) => b !== "HEAD" && b !== MAIN);

  const ahead = (b) => Number(sh("git", ["rev-list", "--count", `${ref(MAIN)}..${ref(b)}`]));
  const unmerged = remote.filter((b) => ahead(b) > 0);
  const unmergedSet = new Set(unmerged);

  const isAncestor = (a, b) => {
    try {
      sh("git", ["merge-base", "--is-ancestor", ref(a), ref(b)]);
      return true;
    } catch {
      return false;
    }
  };

  // Branch b depends on a if a's unmerged commits are inside b.
  const deps = {};
  for (const b of unmerged) deps[b] = unmerged.filter((a) => a !== b && isAncestor(a, b));
  // Keep only direct deps (drop a if some other dep already contains a).
  const directDeps = {};
  for (const b of unmerged) directDeps[b] = deps[b].filter((a) => !deps[b].some((c) => c !== a && deps[c].includes(a)));

  // Files each branch changes on its own: a stacked branch is diffed against the branch it sits on,
  // so overlaps inherited from that branch aren't reported twice.
  const files = {};
  for (const b of unmerged) {
    const from = directDeps[b].length === 1 ? ref(directDeps[b][0]) : ref(MAIN);
    files[b] = new Set(lines(sh("git", ["diff", "--name-only", `${from}...${ref(b)}`])));
  }

  // Recently finished PRs (merged or closed without merging), newest first.
  const history = JSON.parse(
    sh("gh", ["pr", "list", "--state", "closed", "--limit", String(HISTORY_LIMIT),
      "--json", "number,title,headRefName,baseRefName,state,mergedAt,closedAt,mergedBy,mergeCommit,url"]),
  ).sort((a, b) => (b.mergedAt ?? b.closedAt).localeCompare(a.mergedAt ?? a.closedAt));

  return { prs, mergedHeads, unmerged, unmergedSet, deps, directDeps, files, history };
}

function renderHistory(history) {
  if (!history.length) return ["## History", "", "No merged or closed PRs yet.", ""];
  const when = (iso) =>
    new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

  // gitGraph of main, oldest first: each PR branches off main and merges back (or is abandoned).
  const graph = ["```mermaid", "gitGraph", "  commit id: \"start\""];
  for (const p of [...history].reverse()) {
    const br = `pr${p.number}-${p.headRefName.replace(/[^A-Za-z0-9-]/g, "-")}`;
    graph.push(`  branch ${br}`, `  checkout ${br}`);
    if (p.state === "MERGED" && p.baseRefName === MAIN) {
      graph.push(`  commit id: "#${p.number} ${p.headRefName}"`, "  checkout main",
        `  merge ${br} tag: "#${p.number} ${p.mergeCommit?.oid.slice(0, 7) ?? ""}"`);
    } else {
      const note = p.state === "MERGED" ? `merged into ${p.baseRefName}` : "closed";
      graph.push(`  commit id: "#${p.number} ${p.headRefName} (${note})" type: REVERSE`, "  checkout main");
    }
  }
  graph.push("```");

  const rows = history.map((p) => {
    const merged = p.state === "MERGED";
    let result = merged ? "✅ merged" : "❌ closed";
    if (merged && p.baseRefName !== MAIN) result = `⚠️ merged into \`${p.baseRefName}\`, not \`main\``;
    return `| ${when(p.mergedAt ?? p.closedAt)} | [#${p.number}](${p.url}) ${p.title} | \`${p.headRefName}\` → \`${p.baseRefName}\` | ${result} | ${merged && p.mergeCommit ? `\`${p.mergeCommit.oid.slice(0, 7)}\`` : "—"} | ${merged ? (p.mergedBy?.login ?? "—") : "—"} |`;
  });

  return [
    "## History",
    "",
    `Last ${history.length} finished PRs. A PR merged into a branch other than \`main\` is flagged ⚠️: its work only reaches \`main\` when that branch merges.`,
    "",
    ...graph,
    "",
    "| When | PR | Branch → base | Result | Merge commit | By |",
    "|---|---|---|---|---|---|",
    ...rows,
    "",
  ];
}

function render({ prs, mergedHeads, unmerged, unmergedSet, deps, directDeps, files, history }) {
  const prByHead = Object.fromEntries(prs.map((p) => [p.headRefName, p]));
  const label = (b) => (prByHead[b] ? `#${prByHead[b].number} ${b}` : `${b} (no PR)`);
  const nodes = unmerged.filter((b) => prByHead[b] || deps[b] !== undefined);

  // Merge order: Kahn's topological sort, lowest PR number first; branches without a PR last among peers.
  const rank = (b) => prByHead[b]?.number ?? 10_000;
  const remaining = new Set(nodes);
  const order = [];
  while (remaining.size) {
    const ready = [...remaining].filter((b) => directDeps[b].every((d) => !remaining.has(d)));
    const pick = (ready.length ? ready : [...remaining]).sort((a, b) => rank(a) - rank(b))[0];
    order.push(pick);
    remaining.delete(pick);
  }

  // Overlapping files between branches that don't contain each other.
  const overlaps = [];
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const [a, b] = [nodes[i], nodes[j]];
      if (deps[a].includes(b) || deps[b].includes(a)) continue;
      const shared = [...files[a]].filter((f) => files[b].has(f));
      if (shared.length) overlaps.push({ a, b, shared });
    }
  }
  const overlapWith = (b) => overlaps.filter((o) => o.a === b || o.b === b);

  const actions = (b) => {
    const pr = prByHead[b];
    const out = [];
    const waitingOn = directDeps[b];
    if (!pr) out.push("Push is done but there is no PR: run `/pr-check`, then ask to open one into `main`.");
    if (pr) {
      const base = pr.baseRefName;
      if (base !== MAIN) {
        const baseGone = !unmergedSet.has(base) || mergedHeads.has(base);
        if (baseGone) out.push(`⚠️ Base is \`${base}\`, which is already merged: **retarget to \`main\` now** (\`gh pr edit ${pr.number} --base main\`).`);
        else out.push(`Stacked on \`${base}\`: after ${label(base)} merges, retarget to \`main\` (\`gh pr edit ${pr.number} --base main\`).`);
      }
      if (pr.mergeable === "CONFLICTING") out.push("❌ GitHub reports conflicts with its base: rebase on `main` and push.");
      if (pr.isDraft) out.push("Draft: mark ready for review first.");
    }
    const extraWaits = waitingOn.filter((d) => d !== pr?.baseRefName);
    if (extraWaits.length) out.push(`Wait for ${extraWaits.map(label).join(", ")} to merge first (its commits are inside this branch).`);
    const ov = overlapWith(b);
    if (ov.length) {
      const shared = [...new Set(ov.flatMap((o) => o.shared))];
      const others = ov.map((o) => label(o.a === b ? o.b : o.a));
      const lock = shared.includes("pnpm-lock.yaml") ? " Rerun `pnpm install` if the lockfile conflicts." : "";
      out.push(`Touches the same files as ${others.join(", ")} (${shared.slice(0, 3).map((f) => `\`${f}\``).join(", ")}${shared.length > 3 ? ", …" : ""}): if one of them merges first, rebase this on \`main\`.${lock}`);
    }
    return out;
  };

  const status = (b) => {
    const pr = prByHead[b];
    if (!pr) return "🟡 needs PR";
    if (pr.mergeable === "CONFLICTING") return "❌ conflicts";
    if (directDeps[b].length) return "⏳ blocked";
    if (pr.baseRefName !== MAIN) return "⚠️ retarget";
    return "✅ ready";
  };

  const id = (b) => b.replace(/[^A-Za-z0-9]/g, "_");
  const mermaid = [
    "```mermaid",
    "graph LR",
    `  main[(main)]`,
    ...nodes.map((b) => `  ${id(b)}["${label(b)}<br/>${status(b)}"]`),
    ...nodes.map((b) => (directDeps[b].length
      ? directDeps[b].map((d) => `  ${id(d)} --> ${id(b)}`).join("\n")
      : `  main --> ${id(b)}`)),
    ...overlaps.map((o) => `  ${id(o.a)} -. shared files .- ${id(o.b)}`),
    "```",
  ];

  const now = new Date().toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
  const md = [
    "# Merge flow",
    "",
    `_Generated ${now} by \`pnpm merge-flow\` from GitHub and \`origin\`. Do not edit by hand; it is rewritten automatically._`,
    "",
    "Rule: every PR targets `main` and merges on its own. Stacked branches merge bottom-up, retargeting each to `main` once the one below it merges.",
    "",
    "## Graph",
    "",
    ...mermaid,
    "",
    "## Merge order",
    "",
    "| # | Branch | PR | Status | What to do |",
    "|---|---|---|---|---|",
    ...order.map((b, i) => {
      const pr = prByHead[b];
      const prCell = pr ? `[#${pr.number}](${pr.url}) ${pr.title}` : "—";
      const todo = actions(b);
      return `| ${i + 1} | \`${b}\` | ${prCell} | ${status(b)} | ${todo.length ? todo.join("<br>") : "Merge when approved."} |`;
    }),
    "",
    "## Legend",
    "",
    "- ✅ ready: targets `main`, no unmerged dependencies, no conflicts.",
    "- ⏳ blocked: contains commits from another unmerged branch.",
    "- ⚠️ retarget: base branch is not `main`.",
    "- ❌ conflicts: GitHub can't merge it into its base.",
    "- 🟡 needs PR: pushed branch with unmerged commits and no open PR.",
    "",
  ];
  if (!nodes.length) md.splice(6, md.length, "Nothing to merge: every branch is in `main`.", "");
  return [...md, ...renderHistory(history)].join("\n");
}

const hookMode = process.argv.includes("--hook");
try {
  if (hookMode && !shouldRunFromHook()) process.exit(0);
  writeFileSync(OUT, render(collect()));
  if (!hookMode) console.log(`Wrote ${OUT}`);
} catch (err) {
  if (hookMode) process.exit(0); // never block Claude on a failed refresh
  console.error(err.stderr?.toString() || err.message);
  process.exit(1);
}
