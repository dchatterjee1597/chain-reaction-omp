# Controlled first-deployment runbook

> This historical private-release procedure predates public play. The current build also exposes public rooms without an invitation and adds the v2 SQLite migration for PUBLIC_LOBBY. Before rollout, rehearse both bindings in staging, verify the private room survives the upgrade, and test public creation, joining, reconnect, forfeit, solo and rollback. Do not treat the historical release record as evidence that v2 has been deployed.

> **STOP:** Stage 9C1 is production preflight only. Completing it is not approval to generate credentials, create a production secrets file, upload code or secrets, apply the Durable Object migration, deploy, send production smoke traffic, or create production room/session data.

This runbook follows current Cloudflare guidance for [Workers secrets](https://developers.cloudflare.com/workers/configuration/secrets/), [Wrangler commands](https://developers.cloudflare.com/workers/wrangler/commands/workers/), [Durable Object migrations](https://developers.cloudflare.com/durable-objects/reference/durable-objects-migrations/), [preview URL limitations](https://developers.cloudflare.com/workers/versions-and-deployments/preview-urls/), and [rollbacks](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/).

## 1. Stage 9C1: preflight only

Stage 9C1 performs only:

- repository and configuration inspection;
- complete local release checks;
- read-only Cloudflare authentication, Worker-name, deployment, and version inspection;
- verification of the current first-deployment workflow;
- documentation correction.

It generates no credential, creates no secret file, uploads nothing, applies no migration, deploys nothing, changes no route or traffic, and creates no production Durable Object state.

The local preflight is:

```powershell
git status --short
git diff -- SPEC.md
npm run check:release
npx wrangler check startup
npm audit
```

`npm run check:release` includes the production build, all Worker/domain and client tests, the serial real-browser suite, and `npm run check:bundle`. The bundle verifier invokes only `wrangler deploy --dry-run --outdir` and removes its ignored output; a dry run does not upload code/assets/secrets, create a Worker/version, apply a migration, enable `workers.dev`, or change traffic.

Inspect `worker-startup.cpuprofile`, then delete it. Confirm `.e2e-runtime`, `.release-bundle`, `.production-secrets.json`, `.dev.vars`, and temporary dry-run output are absent before handoff.

## 2. Explicit Stage 9C2 approval gate

Stop after Stage 9C1 and present the reviewed commit/diff, current test report, dependency audit, bundle result, configured Worker name, redacted account confirmation, read-only no-existing-Worker result, intended command, and deployment window.

The owner must separately authorize Stage 9C2 before any of these occur:

1. real credential generation;
2. creation of `.production-secrets.json`;
3. upload of all three Worker secrets;
4. upload and first deployment of Worker code/assets;
5. application of the initial `new_sqlite_classes` migration;
6. enabling the configured `workers.dev` route and changing live traffic;
7. production smoke traffic;
8. creation of production room/session data.

Stage 9C1 completion, review, or commit is not Stage 9C2 approval. Obtain a final explicit go/no-go immediately before the first deploy command.

## 3. Why the first deployment is one operation

`wrangler versions upload` is not valid for this first release for two independent reasons:

- it cannot create the first version of a Worker that does not yet exist; Wrangler requires `deploy` first;
- Cloudflare does not permit an undeployed version containing a new Durable Object class lifecycle migration. The initial `new_sqlite_classes` migration must be applied with `wrangler deploy` and is atomic rather than gradual.

Both `wrangler deploy` and `wrangler versions upload` support `--secrets-file`, but only `deploy` is suitable here. `wrangler secret put` also creates a version and deploys it immediately, so three sequential secret commands could expose incomplete intermediate configurations and must not be used.

Workers implementing Durable Objects do not receive version preview URLs. There is no preview-URL substitute for this first deployment and no safe undeployed first-version promotion step.

## 4. Stage 9C2 credential-generation ceremony

Only after explicit Stage 9C2 credential-generation approval:

1. The owner deliberately runs the accepted local generator:

   ```powershell
   npm run generate:secrets
   ```

2. The generator displays `ADMIN_PASSPHRASE`, `ADMIN_PASSWORD_HASH`, `SESSION_SIGNING_KEY`, and `INVITE_TOKEN`. It writes no file and invokes no Wrangler or deployment command.
3. The owner immediately saves **only `ADMIN_PASSPHRASE`** in Google Password Manager as the password for the eventual `/admin` URL.
4. The owner verifies that the saved `ADMIN_PASSPHRASE` is exactly 43 characters.
5. `ADMIN_PASSPHRASE` must never be placed in `.production-secrets.json`, uploaded to Cloudflare, placed in `.dev.vars`, committed, logged, stored in SQL, included in screenshots, or pasted into Codex or ChatGPT.
6. Only `ADMIN_PASSWORD_HASH`, `SESSION_SIGNING_KEY`, and `INVITE_TOKEN` proceed to the temporary Worker secrets file.

The passphrase represents 32 random bytes encoded as unpadded base64url. The Worker receives only its versioned `sha256-token$1$` verifier.

## 5. Temporary production secrets file

After the owner has saved and rechecked the passphrase, create this one temporary ignored file in the repository root:

```text
.production-secrets.json
```

It must contain exactly one JSON object with exactly these three fields, no comments, and no trailing explanatory material:

```json
{
  "ADMIN_PASSWORD_HASH": "<insert generated verifier>",
  "SESSION_SIGNING_KEY": "<insert generated signing key>",
  "INVITE_TOKEN": "<insert generated invitation token>"
}
```

Requirements:

- `.production-secrets.json` is explicitly ignored by Git.
- It must not contain `ADMIN_PASSPHRASE`.
- Do not place it in documentation, screenshots, chat, tickets, archives, cloud drives, or password-manager notes.
- Do not use it for any command except the explicitly approved first deploy command below.
- Delete it only after the deployment and smoke verification have succeeded and the three Worker bindings are confirmed. Confirm its absence afterward.
- If deployment does not occur, retain it only in the owner's controlled local session or securely delete it; never improvise another upload path.

Do not create this file during Stage 9C1.

## 6. Final Stage 9C2 go/no-go

Immediately before deployment, confirm:

- the owner has explicitly approved the command and current deployment window;
- Git points at the reviewed Stage 9C1/9C2-ready commit and the intended diff is clean;
- all release checks still pass;
- the authenticated Cloudflare account and configured Worker name `chain-reaction-omp` are correct;
- no Worker with that name has appeared since preflight;
- `wrangler.jsonc` preserves `GAME_ROOM`, `GameRoom`, `primary-room-v1` and migration `v1` and adds `PUBLIC_LOBBY` with `PublicLobby` in migration `v2`;
- `.production-secrets.json` is ignored, valid JSON, and contains exactly the three required keys;
- `ADMIN_PASSPHRASE` is absent from that file;
- the owner understands that there is no undeployed preview, gradual first deployment, or previous version to roll back to.

Do not print the file or its values during these checks.

## 7. One-command first deployment

The intended Stage 9C2 command is:

```powershell
npx wrangler deploy --secrets-file .production-secrets.json --strict --message "Approved first production deployment"
```

This single remote operation:

- uploads the reviewed Worker code and frontend assets;
- supplies all three required Worker secrets together;
- creates the first Worker version and deployment;
- atomically applies the initial Durable Object class lifecycle migration;
- enables the configured `workers.dev` route;
- changes live traffic immediately to the new deployment.

It is permitted only after the final explicit Stage 9C2 approval. Do not run an initial placeholder deployment, three sequential `secret put` commands, `versions upload`, a gradual first deployment, or any deployment missing a required secret.

## 8. First-deployment limitations and recovery boundary

- There is no previous production version before the first deployment, so there is nothing to roll back to.
- The initial Durable Object class lifecycle migration is atomic and cannot be gradually deployed.
- Cloudflare does not allow rollback across a Durable Object class lifecycle change. Later code rollback must also respect persisted-data compatibility.
- Production invitation links remain private until the complete smoke sequence passes.
- The first smoke test should create only the minimum necessary production identity, room, session, and match state.
- A Durable Object instance and its SQLite data are created when the deployed Worker first accesses the named object, not merely because the local preflight ran.
- If smoke testing finds a defect, stop sharing the URL and invitation, preserve diagnostics, and prepare a focused reviewed correction. Do not delete the Worker, Durable Object namespace, migration history, or SQLite state, and do not reflexively rotate secrets.

## 9. Stage 9C2 production smoke sequence

Use the assigned production URL and fresh, separate browser profiles. Record the deployment version ID and start time without recording secrets.

1. Record the assigned `workers.dev` URL but do not share it or the invitation URL.
2. Request `GET /api/health` and confirm the non-sensitive healthy response.
3. Navigate directly to `/` and `/admin` over HTTPS.
4. Visit a deliberately invalid invitation path and confirm the generic privacy-preserving result with no room disclosure.
5. In a guest profile, exchange the valid private invitation and confirm the address bar is cleaned to `/join`.
6. In the administrator profile, log in using the Google Password Manager entry; do not copy the passphrase into logs or notes.
7. Submit and approve one real guest admission from a separate profile or device.
8. Confirm administrator/guest WebSocket synchronization and lobby presence.
9. Select Playing, set both participants Ready, and start the match.
10. Make one legal move and confirm authoritative board/turn synchronization.
11. Refresh the guest in the same browser profile and confirm identity/state restoration.
12. Use End Game, confirm the authoritative lobby reset, and leave both participants Not Ready.
13. Inspect only bounded safe Worker logs. Confirm no passphrase, verifier, signing key, invitation token, cookie, session credential, or complete request headers appear in browser console, URLs, or logs.
14. Confirm application health and record the smoke result. Delete `.production-secrets.json` and confirm it is absent.

Only after every step passes and the deployment record receives final independent review may the invitation URL be shared with friends.

## 10. Normal operation, observability, and later releases

Start and end matches only through the application UI. Avoid deployments during a match. Read-only inventory commands include:

```powershell
npx wrangler deployments list --name chain-reaction-omp
npx wrangler versions list --name chain-reaction-omp
```

`npx wrangler tail` opens a remote log stream; use it only with approval, a narrow time window, and no secret/session logging. Do not change observability or routes merely to investigate a smoke failure.

For later releases, repeat local validation and independent review. `versions upload` may be considered only after the Worker exists and only for a version with no new Durable Object lifecycle migration. Any lifecycle migration still requires an atomic deployment and prevents rollback across that change.

## 11. Conservative rollback after later deployments

Rollback becomes possible only after a later deployment has a previously deployed compatible version. Inspect deployments/versions read-only, verify there is no intervening Durable Object lifecycle change or incompatible persisted-data change, and obtain explicit approval before running a rollback.

Never use rollback as destructive storage recovery. Cloudflare leaves connected resources unchanged, and rollback is disallowed across a Durable Object class lifecycle change. If compatibility is uncertain, stop and investigate instead of deleting or recreating state.

## 12. First-deployment completion record

The controlled first deployment completed on 2026-07-18 from commit `eda10c1 — Prepare controlled first deployment`:

- Base URL: `https://chain-reaction-omp.dchatterjee1597.workers.dev`
- Administrator entry: `https://chain-reaction-omp.dchatterjee1597.workers.dev/admin`
- Active version: `05e73176-6ed7-4b26-a7b7-e243ec668664` (version 1)
- Active deployment: `a115a9dc-b754-440b-a85f-601bf3a184fa`
- Traffic: one active version at 100%
- Durable Object migration: tag `v1` applied with `GAME_ROOM`/`GameRoom`
- Worker secrets: all three required values supplied together; `ADMIN_PASSPHRASE` was not uploaded
- Assets and configured observability: enabled and smoke-verified
- Public route/header/privacy checks: passed
- Owner-operated administrator-and-guest match, restoration, End Game, lobby reset, console, and observability checks: passed
- Temporary `.production-secrets.json`: deleted and confirmed untracked; `.dev.vars` absent
- Complete invitation URL: saved privately and intentionally not recorded here

The first command attempt uploaded three reviewed assets but stopped before any version or deployment because the account initially lacked a `workers.dev` subdomain. After the owner created that subdomain and approved one retry, the same exact command succeeded. There were two command attempts, one created version, and one active deployment. No separate secret upload, additional Worker, custom domain, destructive recovery, commit, or push occurred.

The deployment is smoke-verified but still awaits final independent review before the private invitation is shared.
