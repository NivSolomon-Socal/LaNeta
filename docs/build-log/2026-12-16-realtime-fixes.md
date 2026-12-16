# Realtime fixes: notifications per user, fresh socket token on every connect

| | |
|---|---|
| **Status** | 🔵 branch only |
| **Branch** | `realtime-fixes` |
| **PR** | none (no PR until `client` merges) |
| **Dates** | started 2026-12-16 |
| **Last updated** | 2026-12-16 |
| **Last logged commit** | `e85ca3a` Merge branch 'client' into realtime-fixes |
| **Tests** | client 44 → 50 (2026-12-16); other workspaces untouched, not run |
| **Depends on** | `client` (`apps/client` exists only there) |
| **Stacked on** | `client` (#75) |

## Why

Two gaps found in the client review, each checked in the code before the fix:
- Notifications were stored in `localStorage` under one shared key, `laneta_notifications`. After user A signed out and user B signed in on the same browser, B saw A's notifications, and B's list was saved over A's.
- The socket was created once with the Clerk token fetched at that moment (`auth: { token, clerkId }`). Socket.io reuses that object on automatic reconnects, so a reconnect after the token expired was refused. If the first `getToken()` returned null, no socket was created at all.

## Goals

1. Each user's notifications are stored under their own key and never shown to, or saved under, another user.
2. Signing out or changing user clears the list on screen.
3. Every connection attempt, reconnects included, sends a fresh token.

## Non-goals

- Gap numbers not listed here (handled elsewhere).
- Moving notifications to the server: they stay in the browser.

## Anti-goals

- The old shared key must not leak into a user's list: it is deleted, not migrated.
- A list loaded for one user must never be written under another user's key, even for one render between a user change and the reload.

## Design

### Notification storage (`src/lib/notification-storage.ts`)
`notificationsKey(userId)` is `laneta_notifications:<clerkId>`. `loadUserNotifications` returns `[]` for a missing, corrupt or non-array value. `saveUserNotifications` keeps the first `max` (50) items and ignores storage errors. `removeLegacyNotifications` deletes the old shared key.

### Provider (`src/contexts/SocketContext.tsx`)
- State is `{ owner, items }`. The list given to the app is `items` only when `owner` equals the current user (`clerkId` of the signed-in user), otherwise an empty list.
- An effect on the user id removes the legacy key and loads that user's list (an empty one when signed out).
- The save effect writes only when `owner` equals the current user.

### Socket auth (`src/lib/socket-auth.ts`)
`buildSocketAuth(getToken, clerkId)` returns the function form of the socket.io `auth` option. It calls `getToken()` for each attempt and answers `{ token, clerkId }`; if `getToken()` fails it answers `{ clerkId }` and the worker refuses the connection, which socket.io retries. `connect()` no longer waits for a token before creating the socket.

## Calls made by Claude

- The legacy key is deleted, not migrated to the first user who signs in, because there is no way to know whose notifications it holds (2026-12-16).
- A failed token fetch sends the connection without a token instead of cancelling it, so socket.io's own retry handles it (2026-12-16).
- The provider and `connect()` have no unit test: no React test setup exists in the client; the two helpers are tested (2026-12-16).

## Changelog

### 2026-12-16: latest `client` merged in
- **Why:** bring the branch up to date with its base, so it has `client`'s nested-button fix (WatchButton beside the selection button instead of inside it: hydration error on the event page) and the Google Translate guard. **Asked by:** the user ("update all of the branches that checked out from client").
- **Changed:** nothing in this branch's own behaviour. The architecture doc keeps this branch's **Last updated** line.
- **Commits:** `e85ca3a` Merge branch 'client' into realtime-fixes
- **Tests:** client 50 passed.
- **Checked:** `tsc --noEmit` and tests after the merge.

### 2026-12-16: first version (gaps 3 and 14)
- **Why:** the two gaps above. **Asked by:** the user.
- **Changed:** see Design; before → after as listed under Why.
- **Commits:**
  - `cf97108` realtime-fixes: store notifications per user and clear on sign-out/user change (gap 3)
  - `61849cb` realtime-fixes: fetch a fresh auth token on every socket connection attempt (gap 14)
- **Files:** `apps/client/src/contexts/SocketContext.tsx`, `apps/client/src/lib/{notification-storage,socket-auth}.ts`
- **Tests:** client 44 → 50 (`notification-storage.test.ts` 4, `socket-auth.test.ts` 2).
- **Checked:** `pnpm lint` (tsc) and `pnpm test` in `apps/client`. No browser check.

## Implementation

| Path | Role |
|---|---|
| `apps/client/src/lib/notification-storage.ts` | per-user key, load, save, legacy key removal |
| `apps/client/src/lib/socket-auth.ts` | `buildSocketAuth` |
| `apps/client/src/contexts/SocketContext.tsx` | owner-tagged notification state, load/save effects, function-form `auth` |

Commits (oldest first): `cf97108`, `61849cb` (2026-12-16).
- `e85ca3a` 2026-12-16 Merge branch 'client' into realtime-fixes


## Verification

Client: tsc clean, 50 tests pass (2026-12-16).

## Open issues & follow-ups

- Not checked in a browser: switching users on one browser, a reconnect after token expiry.
- Notifications saved by older builds under the shared key are lost (deleted on first load).
- No PR until `client` merges into `main`.
