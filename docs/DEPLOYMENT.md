# Controlled deployment runbook

> **STOP:** Stage 9A completion is not approval to generate production credentials, upload secrets, create a remote Worker version, or change production traffic. Every command in sections 3–10 requires a new, explicit project-owner approval. No such command was run while preparing this document.

This runbook follows the current Wrangler version/deployment model and Cloudflare's [Workers secrets](https://developers.cloudflare.com/workers/configuration/secrets/), [versions and deployments](https://developers.cloudflare.com/workers/versions-and-deployments/), and [Wrangler command](https://developers.cloudflare.com/workers/wrangler/commands/) documentation.

## 1. Local preflight

These commands are local-only. The release bundle verifier uses `wrangler deploy --dry-run --outdir`; it does not authenticate, upload, deploy, create a Worker, or change traffic.

```powershell
npm ci
npm run install:e2e-browser
npm run check:release
npx wrangler check startup
npm audit
```

Inspect and delete `worker-startup.cpuprofile` after the startup check. Confirm `SPEC.md` is unchanged, no `.dev.vars` or production secret material is tracked, `.e2e-runtime` and `.release-bundle` are absent, the release evidence is independently reviewed, and `wrangler.jsonc` still contains the `GAME_ROOM` Durable Object binding and initial `new_sqlite_classes` migration.

## 2. Explicit owner approval gate

Stop here and present the exact commit, diff, dependency audit, test totals, browser report, bundle verification, proposed Worker name/environment, account, route, and deployment window to the project owner. Obtain explicit approval separately for:

1. production credential generation;
2. uploading all three Worker secrets in one reviewed version;
3. creating/uploading that version and its Durable Object migration metadata;
4. changing live traffic to the reviewed version;
5. running the post-deployment smoke test.

Approval of implementation or Stage 9A review alone grants none of these permissions. Avoid a deployment while a match is running.

## 3. Production credential generation

**Local, sensitive, approval-required.** Only the owner runs:

```powershell
npm run generate:secrets
```

The generator prints a 32-byte/43-character `ADMIN_PASSPHRASE`, a `sha256-token$1$` `ADMIN_PASSWORD_HASH`, and random `SESSION_SIGNING_KEY` and `INVITE_TOKEN` values. It writes no file and invokes no Wrangler command.

- `ADMIN_PASSWORD_HASH`, `SESSION_SIGNING_KEY`, and `INVITE_TOKEN` are the only Worker secrets.
- `ADMIN_PASSPHRASE` is owner-held login material. Never upload it, put it in `.dev.vars`, commit it, paste it into logs/tickets/chat, or include it in a Wrangler secrets file.
- Move the passphrase immediately to the owner's password manager. Prepare the three Worker secret values in a tightly controlled temporary JSON or dotenv file outside the repository only for the single reviewed upload in section 5, then securely remove that temporary file after verification.

## 4. Optional ignored local production-like configuration

**Local-only, sensitive, optional.** If the owner explicitly approves a production-like local smoke test, create the already-ignored `.dev.vars` manually from `.dev.vars.example` with exactly:

```dotenv
ADMIN_PASSWORD_HASH="..."
SESSION_SIGNING_KEY="..."
INVITE_TOKEN="..."
```

Never add `ADMIN_PASSPHRASE`. Never overwrite an existing `.dev.vars` without inspecting it and obtaining approval. A local Vite/Wrangler run can create local Durable Object state under ignored local persistence, but it does not create production state.

## 5. Remote secret provisioning

**Remote mutation, secret upload, version creation; does not change live traffic.** Reconfirm the target account, Worker name, environment, reviewed commit, and that the controlled secrets file contains all and only the three required keys. Then the owner may run one atomic version upload:

```powershell
npx wrangler versions upload --strict --secrets-file "C:\owner-controlled\chain-reaction-production-secrets.json" --message "Reviewed first production candidate"
```

This command uploads code/assets and all three secrets and creates a remote Worker version. It does **not** send that version live. It may register the configured Durable Object migration with that version. Record the returned version ID without recording secret values.

Do not use three sequential `wrangler secret put` commands: `secret put` creates and deploys a new version, so that sequence can expose intermediate versions with an incomplete secret set. `versions upload --secrets-file` establishes one reviewable version boundary. Omitted secrets are additive rather than deletions, so inspect the target before later rotations.

## 6. First deployment

**Remote live-traffic change, approval-required.** Review the uploaded version and dry-run deployment selection first:

```powershell
npx wrangler versions list
npx wrangler versions deploy <REVIEWED_VERSION_ID>@100% --dry-run
```

`versions list` is read-only. The `--dry-run` deploy selection does not change traffic. After a final explicit go/no-go decision, the owner runs:

```powershell
npx wrangler versions deploy <REVIEWED_VERSION_ID>@100% --message "Approved first production deployment"
```

This creates a deployment and changes live traffic. The first request routed to the named Durable Object can create production Durable Object/SQLite state. Do not use `npm run deploy` for this first controlled release because it combines build/upload/live deployment and obscures the reviewed version boundary.

## 7. Post-deployment smoke testing

**Production requests; may create production Durable Object state.** Use a fresh browser profile and the production HTTPS origin:

1. Verify `/`, `/admin`, direct `/join`, and exact `/join?state=unavailable` load; confirm an extended unavailable query returns a generic 404.
2. Inspect security headers and confirm no roster, room, pending, capacity, presence, or revision data is disclosed before authentication.
3. Log in with the owner-held passphrase. In a separate profile use the invitation URL, deny one request, accept a fresh request, and verify the approved session reconnects.
4. Exercise Playing, Ready, Start Game, one legal move, an invalid opponent activation, End Game, and Return to Lobby.
5. Reload both profiles to confirm normal persistence and identity restoration. Do not deliberately wait three minutes or create eight users unless the owner has approved that production test load.
6. Record time, deployed version ID, outcome, and only bounded non-secret diagnostics. End the test in the lobby.

## 8. Normal operation

Use the application UI to start/end matches and administer guests. Avoid deployments during a running match. For every later release, repeat local preflight and independent review, upload one complete version with the required existing secrets retained, review its version ID, then deliberately deploy that version. Secret rotation is a separate owner-approved security operation, not a routine deploy step.

## 9. Safe observability

Prefer Cloudflare dashboard metrics and bounded Worker logs. Current read-only inventory commands include:

```powershell
npx wrangler deployments list
npx wrangler versions list
```

`npx wrangler tail` opens a remote live-log stream but does not deploy; use it only with approval and narrow filters/time windows. Never log or copy cookies, invitation tokens, passphrases, secret values, full request headers, participant session material, or raw Durable Object storage. Application diagnostics are intentionally bounded safe codes/IDs; preserve that boundary.

## 10. Conservative rollback

If smoke testing finds a release regression, stop new invitations and record the failing version ID. Identify the last known-good version without deleting anything:

```powershell
npx wrangler deployments list
npx wrangler versions list
```

With explicit owner approval, roll live traffic back:

```powershell
npx wrangler rollback <LAST_KNOWN_GOOD_VERSION_ID> --message "Rollback after failed production smoke"
```

Rollback changes live traffic and creates a new deployment. It must not delete the Worker, Durable Object namespace, SQLite-backed object, or migration history. Do not reflexively rotate secrets: existing versions may rely on the same bindings, and rotation can turn a code rollback into an authentication outage. Rotate only for a separately assessed credential compromise, then upload and deploy one complete reviewed secret set. If schema compatibility is uncertain, stop and investigate rather than deleting or recreating state.
