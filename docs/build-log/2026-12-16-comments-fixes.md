# Comments fixes: load-more retry, replies kept in the list, likes from the server, outdated fetches ignored

| | |
|---|---|
| **Status** | 🟡 PR open |
| **Branch** | `comments-fixes` |
| **PR** | [#82](https://github.com/NivSolomon-Socal/LaNeta/pull/82) → `client` |
| **Dates** | started 2026-12-16 |
| **Last updated** | 2026-12-17 |
| **Last logged commit** | `22cbaa7` comments-fixes: wait for Clerk before the first comments fetch |
| **Tests** | client 144 (2026-12-17); api and core comment tests were added with gap 20 and not re-run for this entry |
| **Depends on** | `client` (`apps/client` exists only there) |
| **Stacked on** | `client` (#75) |

## Why

The comment list in the client had several defects (gaps 17 to 23): a failed page load made the infinite-scroll sentinel retry in a loop, replies fetched with "Ver más" lived outside the parent's list (so likes and deletes on them did nothing visible), hearts started unliked because the API never said what the user liked, a slow answer for the previous sort could replace the current list, and the shared comment page cut the event name on the wrong character.

## Goals

1. After a failed page load, no automatic retry; the user retries with a button.
2. Every held reply is shown, and likes and deletes on a reply reach the screen; loading more replies never skips or repeats one.
3. A comment's heart starts right (`isLiked` from the API, fetched only once auth has loaded) and ends right (the answer to the latest tap wins over the optimistic flips, even when the user taps quickly).
4. A comment fetch that a sort or event change replaced never shows.
5. The shared comment page takes team names the way the rest of the client does.

## Non-goals

- The other race guards (sport, top events, odds): they are in `sports-feed-fixes`.
- A live `like` socket event (`onLikeComment` stays a no-op).

## Anti-goals

- `isLiked` must never be true without a valid, active session, and a bad token must never fail the public routes.
- Merging replies must never drop one that arrived live, or hold two with the same id.

## Design

### API

`GET /api/events/:eventId/comments` and `GET /api/comments/:id/replies` stay public. With a valid Bearer token of an active user, each comment and reply carries `isLiked` (one `CommentLike` query per page); otherwise it is `false`. `optionalUserId(req)` in `apps/api/lib/auth.ts` returns the user id or null and never fails the request. `listEventComments` and `listReplies` take an optional `viewerId`.

### Client (`src/components/organisms/comments/`)

- **Load-more** (`load-more.ts`): `shouldLoadMore` is false after a failed load; `CommentSection` shows "Reintentar" (`loadMoreFailed`).
- **Replies** (`comment-state.ts`): replies live in the parent's `replies`; `addLoadedReplies` and `mergeReplies` skip held ids; "Ver más" continues after the last loaded page, or before any load after the preview's last reply as the server sent it (`previewCursor`, read once on `CommentItem`'s first render; `repliesCursor` picks between them), never after a live or own reply, and not moved by a deleted preview reply (deletes are soft, so its id still works as a cursor). `CommentItem` shows all of them and asks `CommentSection` (`onLoadReplies`) to load.
- **Auth before the first fetch**: `commentsViewer` says `wait` while Clerk loads, then `signed-in` or `anonymous`; `CommentSection` fetches only after `wait`, so the first list already carries `isLiked`.
- **Likes**: `flipLike` for the optimistic update, `setLiked` to follow the server's `{ liked }`; `updateComment` reaches replies. `createLikeQueue` sends the like calls for one comment one at a time in tap order, and only the latest tap's answer is applied, so answers arriving out of order can't leave the heart wrong.
- **Outdated fetches** (`src/lib/latest-request.ts`, `createLatestGuard`): every `fetchComments` starts a request; its result, error and `loading` / `loadingMore` reset are ignored when a newer request exists, so a sort change wins over a slower earlier fetch and over a pending load-more. Same file, byte for byte, as in `sports-feed-fixes`.
- **Shared page** (`app/comment/[id]/page.tsx`): teams from `teamsFromName(eventName)` when the market has none.

## Calls made by Claude

- `isLiked` comes from an optional-auth step on the public routes, instead of making them require sign-in (2026-12-16).
- The latest-request guard is copied from `sports-feed-fixes` (identical content) so either branch can merge first (2026-12-16).

## Changelog

### 2026-12-17: `client` merged in (build-log index conflict)
- **Why:** `client` moved on (#76, #77 and #87 merged into it) and PR #82 conflicted with it in the build-log index. **Asked by:** the user, who approved merging `client` into this branch.
- **Changed:** nothing in the code. The only conflict was `docs/build-log/README.md`, where both sides added rows; all rows are kept and this step's row was renumbered after `client`'s.
- **Commits:** `82b824b` Merge client into this branch.
- **Checked:** `tsc --noEmit` and `vitest run` in `apps/client` after the merge.

### 2026-12-17: wait for Clerk before the first comments fetch
- **Why:** a browser run of #82 showed that after a reload every heart started unliked for about a second: the first fetch went out before Clerk loaded, without a token, and only a refetch brought `isLiked`. A tap in that moment acted on the wrong state. **Asked by:** the user ("fix it and push").
- **Changed:** `commentsViewer({ isLoaded, isSignedIn })` returns `wait` / `anonymous` / `signed-in`; the initial fetch waits until auth has loaded.
- **Commits:** `22cbaa7` comments-fixes: wait for Clerk before the first comments fetch
- **Files:** `apps/client/src/components/organisms/comments/comment-state.ts`, `comment-state.test.ts`, `CommentSection.tsx`
- **Tests:** client 144 passed (new `commentsViewer` cases).
- **Checked:** `tsc --noEmit`, `pnpm test` in `apps/client`; in the browser (Playwright, test user `test2+clerk_test`), a liked comment shows a red heart on first paint and every comments request carries the token (before: first requests without a token, heart unliked until a refetch). Signed-out visitors are sent to `/sign-in` from the event page, so that path is covered by the unit test only.

### 2026-12-17: browser run of the review fixes
- **Checked:** in the browser (Playwright, test user, seeded comments in the local DB): own reply + deleted preview reply, then "Ver más" continued after r3 and loaded the hidden replies, and the button went away; a double and a triple tap with the first like answer held back 1.5 s were sent in order and ended matching the database. No code change.

### 2026-12-17: latest `client` merged in (after #77)
- **Why:** bring the branch up to date after `realtime-fixes` (#77) merged into `client`. **Asked by:** the user (merged by them).
- **Changed:** nothing in this branch's own behaviour.
- **Commits:** `71dff3f` Merge client into comments-fixes (after #77)

### 2026-12-17: review fixes for "Ver más" cursor and quick like taps
- **Why:** code review of #82 found two bugs. (1) Before any page loaded, the replies cursor was position 3 of the current list; after a preview reply was deleted and an own or live reply added, that slot held a newer reply, so the hidden replies never loaded and the button repeated an empty request. (2) Each like answer was applied as it arrived, so on a double tap the answer that arrived last decided the heart even if the server handled it first. **Asked by:** the user ("fix both on the branch").
- **Changed:** `previewCursor` keeps the preview's last reply from the first render, and `repliesCursor(preview, loadedCursor)` uses it. `createLikeQueue` serializes like calls per comment, and `handleToggleLike` applies only the latest tap's answer.
- **Commits:** `9e3b0ad` Client fixes: keep the replies preview cursor, serialize like calls
- **Files:** `apps/client/src/components/organisms/comments/comment-state.ts`, `comment-state.test.ts`, `CommentItem.tsx`, `CommentSection.tsx`
- **Tests:** client 103 passed (new cases for `previewCursor` / `repliesCursor` and `createLikeQueue`).
- **Checked:** `tsc --noEmit` and `pnpm test` in `apps/client`. Not run in a browser.

### 2026-12-17: latest `client` merged in (after #76)
- **Why:** bring the branch up to date with its base after `onboarding-fixes` (#76) merged into `client`. **Asked by:** the user.
- **Changed:** nothing in this branch's own behaviour.
- **Commits:** `8e4c8f6` Merge client into comments-fixes (after #76)

### 2026-12-16: latest `client` merged in
- **Why:** bring the branch up to date with its base, so it has `client`'s nested-button fix (WatchButton beside the selection button instead of inside it: hydration error on the event page) and the Google Translate guard. **Asked by:** the user ("update all of the branches that checked out from client").
- **Changed:** nothing in this branch's own behaviour. The architecture doc keeps this branch's **Last updated** line.
- **Commits:** `daaf1b2` Merge branch 'client' into comments-fixes
- **Tests:** client 60 passed.
- **Checked:** `tsc --noEmit` and tests after the merge.

### 2026-12-16: ignore outdated comment fetches after a sort change (gap 19)
- **Why:** `sports-feed-fixes` had this change in `CommentSection.tsx`, which this branch edits too. **Asked by:** the user.
- **Changed:** `CommentSection` starts a guard request in `fetchComments` and ignores results, errors and loading resets of outdated ones. Works with `loadMoreFailed` (a stale failure no longer sets it, because the catch returns early) and with `handleToggleLike`'s refetch (a newer fetch outdates a pending one).
- **Commits:** `cf010d7` comments-fixes: ignore outdated comment fetches after sort change (gap 19)
- **Files:** `apps/client/src/components/organisms/comments/CommentSection.tsx`, `apps/client/src/lib/latest-request.ts` and `latest-request.test.ts` (copied from `sports-feed-fixes`, identical)
- **Tests:** client 58 → 60 (`latest-request.test.ts`).
- **Checked:** `pnpm lint`, `pnpm test` in `apps/client`; `git merge-tree --write-tree sports-feed-fixes comments-fixes` has no conflicts.

### 2026-12-16: first version (gaps 17, 20, 21, 22, 23)
- **Why:** see Why. **Asked by:** the user.
- **Changed:** retry button after a failed load-more; `isLiked` in both comment GETs and the like follows the server; loaded replies kept in the parent list, all shown, de-duplicated; shared page uses `teamsFromName`.
- **Commits:**
  - `b2988fa` comments-fixes: use teamsFromName on shared comment page (gap 23)
  - `e4387a1` comments-fixes: stop load-more loop after an error and offer retry (gap 17)
  - `18d3420` comments-fixes: return isLiked from comments API and follow like answer (gap 20)
  - `110c105` comments-fixes: keep loaded replies in the parent comment list (gap 21)
  - `101f1da` comments-fixes: show all held replies and de-duplicate on merge (gap 22)
- **Files:** `apps/api/lib/auth.ts`, both comment GET routes, `packages/core/src/comments/service.ts`, `apps/client/src/components/organisms/comments/*`, `apps/client/src/app/comment/[id]/page.tsx`, `apps/client/src/services/comments/api.ts`
- **Tests:** new `load-more.test.ts`, `comment-state.test.ts`, `isLiked` cases in both route tests and `service.test.ts`; counts before this branch unknown.
- **Checked:** not recorded in the commits; the client suite passes now (see Verification).

## Implementation

| Path | Role |
|---|---|
| `apps/api/lib/auth.ts` | `optionalUserId` |
| `apps/api/app/api/events/[eventId]/comments/route.ts`, `apps/api/app/api/comments/[id]/replies/route.ts` | pass `viewerId` |
| `packages/core/src/comments/service.ts` | `likedBy`, `isLiked` in lists |
| `apps/client/src/components/organisms/comments/comment-state.ts`, `load-more.ts` | pure list logic, with tests |
| `apps/client/src/components/organisms/comments/CommentSection.tsx`, `CommentItem.tsx` | use them; guard; retry button |
| `apps/client/src/lib/latest-request.ts` | `createLatestGuard` |
| `apps/client/src/app/comment/[id]/page.tsx` | `teamsFromName` |

Commits (oldest first):
- `b2988fa` 2026-12-16 comments-fixes: use teamsFromName on shared comment page (gap 23)
- `e4387a1` 2026-12-16 comments-fixes: stop load-more loop after an error and offer retry (gap 17)
- `18d3420` 2026-12-16 comments-fixes: return isLiked from comments API and follow like answer (gap 20)
- `110c105` 2026-12-16 comments-fixes: keep loaded replies in the parent comment list (gap 21)
- `101f1da` 2026-12-16 comments-fixes: show all held replies and de-duplicate on merge (gap 22)
- `cf010d7` 2026-12-16 comments-fixes: ignore outdated comment fetches after sort change (gap 19)
- `c3e3430` 2026-12-16 comments-fixes: architecture - comment list fixes, isLiked in the comments API
- `daaf1b2` 2026-12-16 Merge branch 'client' into comments-fixes
- `2496044` 2026-12-16 comments-fixes: build log - client merged in
- `8e4c8f6` 2026-12-17 Merge client into comments-fixes (after #76)
- `9e3b0ad` 2026-12-17 Client fixes: keep the replies preview cursor, serialize like calls
- `ea5d6fb` 2026-12-17 comments-fixes: build log and architecture - review fixes for replies cursor and like taps
- `71dff3f` 2026-12-17 Merge client into comments-fixes (after #77)
- `22cbaa7` 2026-12-17 comments-fixes: wait for Clerk before the first comments fetch

## Verification

`tsc --noEmit` and `pnpm test` in `apps/client`: 144 tests pass (2026-12-17). Full `/verify` at `ea5d6fb` (2026-12-17): type-check, build, and core 713 / api 533 / client 103 / sports 269 / redis 40 / db 2 pass; one worker timing test (`odds-email-gate.test.ts`) failed once in the parallel run and passed 3 of 3 alone (not touched by this branch). Browser runs: see the 2026-12-17 Changelog entries.

## Open issues & follow-ups

- PR #82 is open into `client`.
- Deploy order: API before client is safe (the client treats a missing `isLiked` as false).
- Overlap with `sports-feed-fixes`: both carry `latest-request.ts` and its test with identical content.
