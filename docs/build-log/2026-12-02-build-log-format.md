# Build log format: design-doc layout for new step files

| | |
|---|---|
| **Status** | ✅ merged |
| **Branch** | `build-log-format` |
| **PR** | [#17](https://github.com/NivSolomon-Socal/LaNeta/pull/17) → `main` |
| **Dates** | started 2026-12-02 · merged 2026-12-02 (17:36 UTC, merge commit `bdebb4b`) |
| **Depends on** | Build log (#14) |

## Why
Step files recorded what was built, but not the reasoning a reviewer needs: what the step must never do, which other designs were considered, which steps happen outside the code, and which decisions Claude made on its own. The user's design-doc format (Why / Goals / Non-goals / Anti-goals / Approaches / Design / Ops / Calls made by Claude) covers all of these.

## Goals
1. New step files follow the design-doc layout, plus the build-log parts it lacks: status table, Implementation, Verification, Open issues.
2. Every section after the status table is optional, so the format fits small and large steps.
3. Decisions Claude made are listed separately, so the user can correct them.

## Non-goals
- Converting the 12 existing step files. They keep their layout (decided by the user).
- Changing the index format or the `build-log-check.sh` hook.

## Design
### Section mapping
| New section | Replaces |
|---|---|
| Why | Goal |
| What we verified (dated) | new |
| Goals / Non-goals / Anti-goals | first half of Specs |
| Approaches (who picked) | new |
| Design (one subsection per area) | second half of Specs |
| Ops, in order | was mixed into Specs |
| Calls made by Claude | new |
| Implementation / Verification / Open issues & follow-ups | unchanged |

### Writing rules
- Say who decided each choice; Claude's choices go under "Calls made by Claude".
- Anti-goals must be checkable by a test or a review.
- Usual length 60–200 lines (was 40–120).
- An existing file keeps the layout it was written in.

## Calls made by Claude
- The "What we verified" section is dated in its heading.
- The usual length moves to 60–200 lines.
- A section with nothing in it is left out rather than written as "none".

## Implementation
- `.claude/skills/build-log/SKILL.md`: new step-file template, updated writing rules and description; the update-in-place step says older files are not converted.
- `docs/build-log/README.md`: row for this step.

## Verification
- The skill's YAML front matter parses (`name`, `description`, `argument-hint`).
- This file is the first one written in the new layout.
