# Client: stop Google Translate from crashing the page

| | |
|---|---|
| **Status** | 🟡 on `client`, part of PR [#75](https://github.com/NivSolomon-Socal/LaNeta/pull/75) → `main` |
| **Branch** | `client` |
| **Date** | 2026-12-16 |
| **Tests** | client 44 passed, `tsc --noEmit` clean |

## Why

Running the client locally showed a runtime `NotFoundError: Failed to execute 'removeChild' on 'Node': The node to be removed is not a child of this node`. This is the known clash between React and Google Translate: Chrome offers to translate a page declared as `lang="es"` to an English-language browser, replaces text nodes with `<font>` wrappers, and React then removes a node that is no longer where it expects. The app is Spanish-only, for Mexican users, so a translation helps nobody and can crash the page (the error boundary shows instead of the page).

Not confirmed by a Chrome translation run (it can't be driven headlessly); the symptom and the fix are the standard ones.

## What changed

`apps/client/src/app/layout.tsx`:

- `translate="no"` on `<html>`.
- `<meta name="google" content="notranslate" />` in `<head>`, for Chrome versions and tools that read the meta instead of the attribute.

## Checked

- `tsc --noEmit` and `vitest run` (44 tests) pass.
- Dev server on a spare port: `/sign-in` renders `<html lang="es" translate="no" class="dark">` and `<meta name="google" content="notranslate"/>`.

## Still open

- Confirm in Chrome with an English-language profile that the translate prompt no longer appears.
- If the error still shows with translation off, it is another cause. The `<head>` also loads GTM and Clarity, which insert script tags before the first script and can produce the same error; that would be a separate change, starting from the call stack.
