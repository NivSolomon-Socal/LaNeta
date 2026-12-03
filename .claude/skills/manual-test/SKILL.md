---
name: manual-test
description: Help the user test the La Neta API by hand - start the API, expose it on a public ngrok URL, get a Clerk session token, and show exactly how to call each endpoint (curl / Postman), including Clerk webhook setup. Use when the user wants to check a functionality manually, asks for an external URL, a token, or "where do I attach the Clerk token".
argument-hint: "[functionality to check, e.g. auth onboarding]"
---

# Manual test: $ARGUMENTS

Starting local processes needs no approval. Writing files or changing Clerk settings does: give the user the steps and let them make the change.

1. **Preconditions.** Postgres is up (`pg_isready`), `apps/api/.env.local` has `DATABASE_URL`, `CLERK_SECRET_KEY` and `CLERK_WEBHOOK_SECRET` (optionally `CLERK_JWT_KEY` for local token checks), and migrations are applied (`pnpm --filter @laneta/db db:deploy`). If a value is missing, tell the user which key it is and where it lives in the Clerk dashboard. **Ask them to put secrets in `.env.local`, not in chat.** If they paste one anyway, use it only in commands and remind them that a pasted secret should be rotated eventually.
2. **Start the API** in the background: `pnpm --filter @laneta/api dev` (port **4000**). Wait for `GET /api/health` to return 200.
3. **Public URL:** run `ngrok http 4000` in the background, then read the URL from `curl -s localhost:4040/api/tunnels | jq -r '.tunnels[0].public_url'`.
4. **Clerk webhook:** tell the user to set the Clerk Dashboard → Webhooks endpoint to `<ngrok-url>/api/webhooks/clerk` (events `user.created`, `user.updated`, `user.deleted`). The URL changes on every ngrok restart. The signing secret must match `CLERK_WEBHOOK_SECRET`.
5. **Get a token** for a test user. Clerk session tokens live about 60 seconds, so give a command they can re-run:
   - Find or create the user: Backend API `GET /v1/users?email_address=...`. Use `+clerk_test@example.com` addresses, and mind the 100-user cap on the dev instance.
   - `POST /v1/sessions` with `{ user_id }`, then `POST /v1/sessions/{id}/tokens`, which returns `jwt`.
   - Put it in a small script under the scratchpad that prints a fresh token, not in the repo.
6. **Show how to call it.** Use a curl per endpoint in the functionality, and say where the token goes: the `Authorization: Bearer <jwt>` header. In Postman, that's the Authorization tab → Bearer Token. List the expected status and body for each one, including one or two edge cases.
7. **Full flow on request** ("create a user and run the full CRUD"): webhook-create the user, then onboard, read, update and delete through webhooks, checking the DB row after each step with `psql`. Clean up the test user at the end.
8. When done, stop the ngrok and dev processes and remind the user to restore the Clerk webhook URL if it pointed to a real environment.
