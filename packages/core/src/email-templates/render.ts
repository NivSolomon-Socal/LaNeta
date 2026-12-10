import { esc } from "../email/html";

// Ported from laneta-server services/email/templateRender.js.

const VAR_REGEX = /\{\{\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\}\}/g;

export { esc as escapeHtml };

/**
 * Replaces `{{name}}` placeholders in `html` with values from `params`, HTML-escaped.
 * Missing, null or empty variables become empty strings, unless they are in
 * `requiredVariables`, in which case it throws.
 */
export function renderTemplate(
  html: unknown,
  params: Record<string, unknown> = {},
  opts: { requiredVariables?: readonly string[] } = {},
): string {
  if (typeof html !== "string") return "";
  const required = new Set(opts.requiredVariables ?? []);
  return html.replace(VAR_REGEX, (_match, name: string) => {
    const value = Object.hasOwn(params, name) ? params[name] : undefined;
    if (value === null || value === undefined || value === "") {
      if (required.has(name)) throw new Error(`Missing required template variable: ${name}`);
      return "";
    }
    return esc(value);
  });
}

/** The deduped `{{var}}` names referenced in `html` (for the editor's "detected variables" hint). */
export function extractVariables(html: unknown): string[] {
  if (typeof html !== "string") return [];
  const seen = new Set<string>();
  for (const match of html.matchAll(VAR_REGEX)) seen.add(match[1]!);
  return [...seen];
}
