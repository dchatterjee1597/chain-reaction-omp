# Chain Reaction OMP implementation plan

This plan tracks delivery against `SPEC.md` version 1.0.0. Milestones are sequential: later milestones do not begin until the current milestone's relevant checks pass and the project owner reviews the result.

## Repository baseline

- [x] Read the complete authoritative `SPEC.md` before changing application code.
- [x] Confirmed there is no applicable `AGENTS.md` in the repository.
- [x] Confirmed the starting repository contains only `SPEC.md` and is not currently an initialized Git worktree.
- [x] Reviewed current official Cloudflare guidance for React/Vite Workers, static assets, Durable Objects, SQLite storage, WebSocket Hibernation, secrets, Wrangler, and Workers Vitest integration.
- [x] Confirmed there are no genuine product blockers or internal contradictions preventing Milestone 0.
- [x] Recorded the Cloudflare configuration decision: use the still-supported legacy Durable Object `migrations` array because `SPEC.md` explicitly requires a v1 `new_sqlite_classes` migration, even though current Cloudflare guidance recommends `exports` for new projects.
- [x] Pinned the compatibility date to `2026-07-10`, the newest date supported by the current local `workerd` release; later dates currently prevent the official Workers Vitest pool from starting.

## Milestone 0 — Repository and Cloudflare bootstrap

Status: **complete; accepted by project owner**

- [x] Bootstrap React, TypeScript, and Vite in this existing directory using the official Cloudflare Vite integration.
- [x] Configure one Worker to serve frontend assets and backend HTTP routes from the same origin.
- [x] Add the `GAME_ROOM` binding for the SQLite-backed `GameRoom` Durable Object using the stable instance name `primary-room-v1`.
- [x] Add the required Wrangler v1 `new_sqlite_classes` migration.
- [x] Add the Durable Object's internal SQLite schema-version table and safe v1 initialization path.
- [x] Prepare a WebSocket upgrade path and hibernation-compatible `GameRoom` handler surface without implementing gameplay or authentication.
- [x] Add strict TypeScript settings and generated Worker binding types.
- [x] Add ESLint, Prettier, and Cloudflare Workers Vitest tooling.
- [x] Add safe local-environment templates and ignore all credentials, local secrets, generated state, and diagnostic exports.
- [x] Add `/api/health` plus placeholder browser routes for `/`, `/admin`, `/join`, and `/join/:inviteToken` with refresh-safe SPA fallback.
- [x] Add scripts for development, tests, watch tests, type checking, linting, formatting checks/fixes, building, and eventual deployment.
- [x] Add focused Milestone 0 tests for HTTP routing, origin validation, WebSocket upgrade acceptance, Durable Object routing/storage initialization, and placeholder frontend routes.
- [x] Run all available checks, fix failures, and record the final results here.
- [x] Stop for project-owner review before Milestone 1.

Final validation:

- `npm run typecheck`: passed; generated Wrangler binding types are current and all strict TypeScript projects compile.
- `npm run lint`: passed with zero warnings.
- `npm run format:check`: passed.
- `npm test`: 2 files passed, 14 tests passed.
- `npm run build`: passed for both the Worker and client environments.
- `npm run check`: passed as the final aggregate gate.
- `npx wrangler check startup`: passed; Wrangler built and analyzed the Worker locally.
- Local `vite preview` smoke test: `/`, `/admin`, `/join`, `/join/example-token`, and `/api/health` all returned HTTP 200; the managed preview was stopped after the check.
- No deployment, production secret creation, or remote resource operation was performed.

## Milestone 1 — Pure deterministic game engine

Status: **complete; accepted by project owner**

- [x] Re-read `SPEC.md` and `TASKS.md`, inspect `package.json` and `package-lock.json`, and confirm no Milestone 1 blocker.
- [x] Replace every direct dependency declared as `"latest"` with its exact existing lockfile resolution without changing the dependency graph.
- [x] Create a pure, isolated `src/engine/` boundary with focused board, rules, cascade, outcome, hashing, and resolution modules.
- [x] Implement the fixed 11 × 6 board, derived adjacency/critical mass/stable capacity, immutable helpers, and maximum stable total.
- [x] Implement typed deterministic rejection for unknown, out-of-bounds, wrong-turn, eliminated-player, and opponent-cell moves.
- [x] Implement simultaneous row-major cascade waves, atomic contributions, ownership conversion, repeated later-wave explosions, and orb conservation.
- [x] Implement opening-round protection, elimination, fixed-order turn progression, eliminated-player skipping, victory, and decisive-wave truncation.
- [x] Implement canonical serialization/hashing, same-move cycle detection, safety ceilings, and impossible-no-owner handling.
- [x] Document and export the small public engine API centered on `resolveMove`.
- [x] Add all 22 engine-test categories from `SPEC.md` section 42.1 plus input-immutability and canonical-byte-equivalence coverage.
- [x] Run and pass type checking, linting, formatting verification, tests, build, and the aggregate check.
- [x] Stop for project-owner review before Milestone 2.

Final validation:

- `npm run typecheck`: passed; generated Worker bindings remain current and the engine compiles in a separate ES-only strict TypeScript project.
- `npm run lint`: passed with zero warnings.
- `npm run format:check`: passed.
- `npm test`: 6 files passed, 48 tests passed, including every engine category required by `SPEC.md` section 42.1.
- `npm run build`: passed for both the unchanged placeholder Worker and client environments.
- `npm run check`: passed as the final aggregate gate.
- Missing-local-secret warnings remain expected because no real secrets were created or added.
- No deployment, production secret creation, remote resource operation, authentication work, room-state work, persistence work, protocol work, lobby work, UI work, or animation work was performed.

## Milestone 2 — Durable room state machine and persistence

Status: **complete; accepted by project owner**

- [x] Re-read `SPEC.md`, `TASKS.md`, applicable Cloudflare guidance, current official documentation, and the accepted Durable Object/engine implementation.
- [x] Confirm no Milestone 2 blocker or specification contradiction and preserve the existing Wrangler `new_sqlite_classes` v1 migration.
- [x] Add `.gitattributes` for LF-normalized repository text and common binary formats without mechanically rewriting unrelated files.
- [x] Define runtime-validated authoritative participant, match, room, pending-resolution, deadline, command-result, and diagnostic models.
- [x] Implement a platform-independent room domain with typed actor contexts, valid principal transitions, exact room revisions, and engine-backed moves.
- [x] Implement atomic randomized match initialization with injectable entropy, secure production randomness, independent unbiased turn/colour shuffles, and the fixed palette.
- [x] Implement stale scope rejection, pending resolution, completion, victory/technical outcomes, End Game, Return to Lobby, and readiness reset.
- [x] Implement administrator holds, lobby disconnection retention, persisted deadlines, due-deadline processing, and idempotent stale-alarm handling.
- [x] Implement durable bounded client-action idempotency and bounded exceptional diagnostics.
- [x] Add application SQL schema version 2, atomic state persistence, runtime-validated reconstruction, and corruption quarantine without changing the Wrangler class migration.
- [x] Keep WebSocket handles ephemeral and leave the Milestone 0 placeholder protocol unchanged.
- [x] Add comprehensive room-domain, SQL persistence, eviction/reconstruction, idempotency, alarm, and corruption tests while preserving all 48 accepted tests.
- [x] Run and pass type checking, linting, formatting verification, tests, build, and the aggregate check.
- [x] Stop for project-owner review before Milestone 3.

Final validation:

- `npm run typecheck`: passed; generated Cloudflare binding types are current and every strict TypeScript project compiles.
- `npm run lint`: passed with zero warnings.
- `npm run format:check`: passed.
- `npm test`: 9 files passed, 92 tests passed, including all 48 accepted engine/bootstrap regression tests and 44 Milestone 2 tests.
- `npm run build`: passed for both Worker and client production environments.
- `npm run check`: passed as the final aggregate gate.
- Missing-local-secret warnings remain expected because Milestone 3 authentication and real secret creation have not begun.
- No commit, push, deployment, production secret creation, remote resource operation, authentication, invitation exchange, guest session, admission UI, production WebSocket protocol, lobby/board UI, or animation work was performed.

## Milestone 3 — Authentication, invitation, admission, and reconnection

Status: **complete; corrective pass accepted by project owner**

- [x] Re-read `SPEC.md`, `TASKS.md`, the accepted room/engine implementation, applicable Cloudflare skills, and current official Cloudflare Web Crypto, secrets, Durable Object SQLite, and Workers guidance.
- [x] Confirm no Milestone 3 blocker or specification contradiction and preserve the accepted engine boundary and Wrangler Durable Object class migration.
- [x] Add Worker-compatible password hashing, opaque signed credentials, centralized cookies, privacy-preserving identifiers, and the non-deploying local secret generator.
- [x] Add application SQL schema version 3 with runtime-validated, bounded administrator/guest/invitation sessions and persisted rate-limit records.
- [x] Extend the authoritative room domain with pending admission, acceptance, denial, expiry, guest removal, and authorized username-edit commands.
- [x] Implement same-origin administrator login/logout, invitation exchange, sanitized session restoration, admission, roster-management, and username routes.
- [x] Integrate session/admission expiry with the existing restart-safe one-alarm scheduler and preserve durable action idempotency.
- [x] Add comprehensive security, HTTP, domain, persistence, reconstruction, cleanup, and no-raw-secret regression tests while preserving all 92 accepted tests.
- [x] Run and pass all requested validation, inspect Wrangler startup output, remove its generated CPU profile if present, and record exact results.
- [x] Stop for project-owner review before Milestone 4.
- [x] Replace the CPU-heavy PBKDF2 login path with the reviewed generated 256-bit administrator credential and versioned SHA-256 digest format.
- [x] Make session retention referentially safe with independent administrator, invitation, inactive-record, and pending-admission bounds.
- [x] Split restrictive API headers from application-shell CSP and serve the exact generic unavailable-invitation shell without room disclosure.
- [x] Add permanent credential, churn/restart, referential-integrity, queue-cap, and joining-page regression coverage.
- [x] Run the complete corrective validation suite, remove any startup profile, and stop for renewed project-owner review.

Final validation:

- `npm run typecheck`: passed; Wrangler bindings are current and every strict TypeScript project compiles.
- `npm run lint`: passed with zero warnings.
- `npm run format:check`: passed.
- `npm test`: 13 files passed, 152 tests passed, including all 92 accepted tests and 60 Milestone 3 tests.
- `npm run build`: passed for both Worker and client production environments.
- `npm run check`: passed as the final aggregate gate.
- `npx wrangler check startup`: passed; Wrangler built and analyzed the Worker locally. The generated 411-byte `worker-startup.cpuprofile` contained only the local root/idle sample and was removed after inspection.
- Expected missing-local-secret warnings remain because no real secrets were generated, written, uploaded, or configured.
- No commit, push, deployment, remote resource creation, production secret operation, themed lobby work, production WebSocket protocol, presence/liveness work, board UI, or animation work was performed.

Corrective-pass validation:

- `git diff --check`: passed.
- `npm run typecheck`: passed; generated Wrangler bindings remain current and all strict TypeScript projects compile.
- `npm run lint`: passed with zero warnings.
- `npm run format:check`: passed.
- `npm test`: 13 files passed, 157 tests passed, including permanent 260-invitation pending/guest restoration, independent session-cap, pending-queue, credential-format, and joining-page CSP regressions.
- `npm run build`: passed for Worker and client production environments; the built `_headers` contains the application CSP.
- `npm run check`: passed as the final aggregate gate.
- `npx wrangler check startup`: passed; the generated 610-byte local CPU profile contained root/idle plus one Worker sample and was removed after inspection.
- `npm audit`: passed with 0 vulnerabilities.
- Expected missing-local-secret warnings remain because no real secrets were generated, written, uploaded, or configured.
- No commit, push, deployment, remote resource operation, or Milestone 4 work was performed.

## Milestone 4 — Join and ready-lobby interfaces

Status: **complete; credential-retry corrective pass accepted by project owner**

- [x] Re-read the complete `SPEC.md`, `TASKS.md`, current repository state, accepted room/security boundaries, applicable Cloudflare skills, and current official Cloudflare React/Workers/Durable Objects guidance.
- [x] Confirm there is no Milestone 4 blocker or specification contradiction and that HTTP login/polling must not alter authoritative WebSocket presence.
- [x] Add only the exact-pinned, minimal React component-test dependencies required for accessible UI behaviour tests (`@testing-library/react` 16.3.2 and `jsdom` 29.1.1).
- [x] Extend role-appropriate session summaries with a runtime-validatable sanitized lobby snapshot, connected status, current participant identity, and authoritative prerequisite results.
- [x] Add cookie-derived same-origin HTTP commands for the current participant's lobby role/readiness and administrator Start Game, preserving room-domain idempotency and server-side revalidation.
- [x] Replace the placeholder client with focused routing, API validation/client, session bootstrap, temporary polling, shared components, admin, join, lobby, and preview boundaries.
- [x] Implement the dark accessible landing, administrator login/management, invitation/admission states, ready lobby, exact prerequisite checklist, destructive guest-removal dialog, and minimal RUNNING/FINISHED handoff screens.
- [x] Add the development-only static `/__ui-preview` route with no credentials, network mutations, or production routing exposure.
- [x] Add comprehensive component, polling, runtime-validation, HTTP authorization/sanitization, Durable Object wrapper, and regression tests while preserving all 157 accepted tests.
- [x] Run every requested validation, visually inspect the local preview and direct protected joining shell, remove `worker-startup.cpuprofile`, record exact results, and stop for project-owner review before Milestone 5.

Validation recorded on 2026-07-16:

- `git diff --check`: passed.
- `npm run typecheck`: passed; Wrangler-generated types are current and all TypeScript projects compile.
- `npm run lint`: passed with zero warnings.
- `npm run format:check`: passed.
- `npm test`: 17 files passed, 193 tests passed (155 Worker/domain tests and 38 client tests).
- `npm run build`: passed for the Worker and client production environments.
- `npm run check`: passed, including its repeated type-check, lint, format, 193-test, and production-build stages.
- `npx wrangler check startup`: passed; the generated `worker-startup.cpuprofile` was inspected as diagnostic output and removed.
- `npm audit`: passed with 0 vulnerabilities.
- Expected missing-local-secret warnings remain because no real secrets were generated, written, uploaded, or configured.
- No commit, push, deployment, secret operation, remote resource operation, or Milestone 5 work was performed.

Deliberately deferred: production WebSocket synchronization and presence/liveness, single-controlling-tab enforcement, the main game board, orb rendering, cascade animations, End Game, Return to Lobby, exceptional outcome dialogs, and deployment.

Focused credential-retry corrective pass:

- [x] Re-read the complete authoritative `SPEC.md`, `TASKS.md`, current security/session implementation, applicable Cloudflare skills, and current official Workers Web Crypto and Durable Objects idempotency guidance.
- [x] Confirm no specification change is required: the correction strengthens the existing opaque-session and durable `clientActionId` requirements without changing product behaviour.
- [x] Add domain-separated HMAC-derived administrator-login and admission credentials while retaining random invitation-exchange credentials and verifier-only persistence.
- [x] Make successful administrator login replay the same durable session and bounded original expiry across Durable Object eviction.
- [x] Make a lost admission response recoverable from the original invitation cookie and action ID across pending, accepted, denied, expired, and revoked states without duplicate persistence or rate-limit consumption.
- [x] Add permanent HTTP, SQL-integrity, rate-limit, altered-payload, and eviction/reconstruction regression tests while retaining all 193 accepted tests and UI behaviour.
- [x] Update the security design documentation, run every requested validation, remove `worker-startup.cpuprofile`, and stop for renewed project-owner review before Milestone 5.

Corrective-pass validation recorded on 2026-07-16:

- `git diff --check`: passed.
- `npm run typecheck`: passed; Wrangler-generated types remain current and all TypeScript projects compile.
- `npm run lint`: passed with zero warnings.
- `npm run format:check`: passed.
- `npm test`: 17 files passed, 200 tests passed (162 Worker/domain tests and 38 client tests).
- `npm run build`: passed for both Worker and client production environments.
- `npm run check`: passed, including its repeated type-check, lint, format, 200-test, and production-build stages.
- `npx wrangler check startup`: passed; the 566-byte profile contained three nodes and three samples with timing data, was inspected, and `worker-startup.cpuprofile` was removed.
- `npm audit`: passed with 0 vulnerabilities.
- Expected missing-local-secret warnings remain because no real secrets were generated, written, uploaded, or configured.
- No specification, dependency, schema, engine, UI, WebSocket, deployment, secret, remote-resource, commit, or push changes were made during this corrective pass.

## Milestone 5 — WebSocket synchronization and presence

Status: **complete; focused corrective pass accepted by project owner; committed as `76d383a — Implement realtime synchronization and presence`**

- [x] Replace the placeholder upgrade with the Durable Object WebSocket Hibernation API and keep all recoverable connection state in safe runtime-validated attachments, durable session/room state, and attached sockets.
- [x] Add the explicit `chain-reaction.v1` shared protocol with independent exact-field runtime validation, a 16 KiB inbound ceiling, bounded violation/rate handling, documented close codes, and all required server events and client actions.
- [x] Authenticate same-origin upgrades exclusively from existing HttpOnly cookies through overwritten internal verifier headers, durable session resolution, and fail-closed category precedence.
- [x] Centralize administrator, guest, pending-admission, and invitation `FULL_SNAPSHOT` construction and role-aware broadcasts without credential, pending-request, diagnostic, or roster privacy leaks.
- [x] Make controlling WebSockets authoritative for approved-participant presence, preserving accepted room commands, revisions, guest retention/Ready reset, running administrator hold/recovery, and deadline paths.
- [x] Enforce one healthy controller per participant identity, reject healthy duplicates with the exact required message, and permit server-decided stale takeover without an unnecessary presence mutation.
- [x] Add application heartbeats, hibernation-safe liveness metadata, stale closure, and earliest-deadline integration with the existing one-alarm scheduler without heartbeat SQL writes.
- [x] Broadcast persisted HTTP admission, username, role, Ready, removal, and Start Game results; support authoritative WebSocket actions including protocol-level `PLACE_ORB` and durable `clientActionId` replay.
- [x] Add the focused browser transport, validated snapshot store, revision-gap recovery, match scoping, bounded exponential reconnect with jitter, visibility recovery, terminal states, cleanup, and bootstrap-poller handoff.
- [x] Integrate realtime state into the accepted joining/lobby views, disable mutations while unsynchronized, retain the Milestone 6 game-interface placeholder, and add socket-free development-preview fixtures.
- [x] Add permanent protocol, attachment, snapshot-privacy, multi-client hibernation, upgrade/authentication, presence, liveness, broadcast, raw-action, transport, synchronized-store, and connection-presentation tests while retaining all 200 accepted tests.
- [x] Document the attachment/authentication/close-code design and local two-browser procedure, run every requested validation, remove `worker-startup.cpuprofile`, and stop for project-owner review before Milestone 6.

Validation recorded on 2026-07-17:

- `git diff --check`: passed.
- `npm run typecheck`: passed; Wrangler-generated bindings are current and all strict TypeScript projects compile.
- `npm run lint`: passed with zero warnings.
- `npm run format:check`: passed.
- `npm test`: 22 files passed, 269 tests passed (208 Worker/domain tests and 61 client tests).
- `npm run build`: passed for Worker and client production environments.
- `npm run check`: passed, including its repeated typecheck, lint, format, 269-test, and production-build stages.
- `npx wrangler check startup`: passed; the 566-byte profile contained three nodes and three samples and was removed afterward.
- `npm audit`: passed with 0 vulnerabilities.
- Expected missing-local-secret warnings remain because no real secrets were generated, written, uploaded, or configured.
- No commit, push, deployment, secret operation, or remote Cloudflare resource operation was performed. Milestone 6 has not begun.

Focused invitation-privacy and revision-reconciliation corrective pass:

- [x] Remove `roomPhase` from the invitation-access WebSocket snapshot type, exact runtime validator, role-aware builder, documentation, fixtures, and integration expectations while preserving pending-admission, approved-guest, and administrator snapshot behavior.
- [x] Add permanent exact-object and privacy regressions proving invitation snapshots expose only `category`, `hostAvailable`, `admissionAvailable`, and `roomFull`, and reject `roomPhase` or any other additional field.
- [x] Represent WebSocket connection health separately from snapshot synchronization, request one replacement snapshot per revision gap, retain the pre-gap revision and rendered snapshot, and refuse state-changing actions until validated reconciliation.
- [x] Keep heartbeat and recovery traffic available during reconciliation, preserve stale-event and match-scope handling, and restore mutation availability only after a valid replacement `FULL_SNAPSHOT`.
- [x] Add controlled transport, synchronized-store, and rendered-control regressions without changing the separately reviewed guest-offline lobby behavior or redesigning the client session/bootstrap lifecycle.
- [x] Run the complete corrective validation suite, remove any generated startup profile, record exact results, and stop for project-owner review without beginning Milestone 6.

Corrective-pass validation recorded on 2026-07-17:

- `git diff --check`: passed.
- `npm run typecheck`: passed; Wrangler-generated bindings remain current and all strict TypeScript projects compile.
- `npm run lint`: passed with zero warnings.
- `npm run format:check`: passed.
- `npm test`: 22 files passed, 273 tests passed (209 Worker/domain tests and 64 client tests), preserving the complete 269-test Milestone 5 baseline and adding four focused regressions.
- `npm run build`: passed for Worker and client production environments.
- `npm run check`: passed, including its repeated typecheck, lint, format, 273-test, and production-build stages.
- `npx wrangler check startup`: passed with local Wrangler 4.111.0; the generated 610-byte profile contained three nodes, three samples, and three time deltas and was removed after inspection.
- `npm audit`: passed with 0 vulnerabilities.
- Expected missing-local-secret warnings remain because no real secrets were generated, written, uploaded, or configured.
- The guest-offline lobby behavior was not changed. The client session/bootstrap lifecycle was not redesigned; the existing hook only gained the transport's separate reconciliation state for mutation locking.
- `SPEC.md`, dependency manifests, accepted engine/domain/persistence/authentication/admission/presence/liveness behavior, and Milestone 6 scope were not changed.
- No commit, push, deployment, secret operation, or remote-resource operation was performed.

## Milestone 6 — Main board and sidebar interface

Status: **complete; accepted by project owner; committed as `3ba493a — Implement main board and sidebar interface`**

- [x] Preserve the accepted HTTP bootstrap and realtime transport while retaining the latest role-appropriate, runtime-validated authoritative full snapshot for game rendering and WebSocket action dispatch.
- [x] Replace the RUNNING/FINISHED placeholder only after an ADMIN or GUEST full snapshot supplies a match; retain a concise synchronization state before that point and return cleanly to the accepted lobby after an authoritative reset.
- [x] Add focused `src/client/game/` board, sidebar, and orchestration components without importing or copying the engine and without adding a client state-management system or dependency.
- [x] Render the fixed row-major 11 × 6 board as 66 square native buttons with acting-player wireframe colour and intentionally temporary static numeric occupied-cell markers.
- [x] Render fixed turn order, explicit current-turn identity, administrator/You badges, independent connection and elimination markers, and neutral spectators derived from the approved roster outside the match-player IDs.
- [x] Implement status text for local, other-player, spectator, disconnected-current-player, resolving, administrator-hold, transport-recovery, pending-move, and generic finished states.
- [x] Enforce the complete observable input-lock matrix for role, phase, match, transport, synchronization/revision recovery, administrator/current/local connection, elimination, turn, cascade resolution, pending submission, cell ownership, and replaced match IDs.
- [x] Dispatch exact accepted `PLACE_ORB` actions with fresh opaque IDs and authoritative match/turn scope while preventing duplicate submission, optimistic board/turn changes, and visible opponent-cell or rejection feedback.
- [x] Add the administrator-only RUNNING End Game control, exact accessible confirmation question, accepted `ADMIN_END_GAME` action, safe pending/rejection handling, and no optimistic reset.
- [x] Add polite live turn/lock announcements, one-based accessible cell names, colour-supplementing text, native button keyboard semantics, and strong focus-visible styling.
- [x] Extend `/__ui-preview` to Milestone 6 with eight fictional socket-free game fixtures using the production components and a no-op controller.
- [x] Add focused authoritative routing, transport/store, board, sidebar, status, accessibility, locking, no-optimism, End Game, match-replacement, and preview-network-isolation tests while preserving all accepted tests.
- [x] Update README.md with the authoritative game-interface flow, temporary count-marker limitation, controls, deferrals, and local preview procedure.
- [x] Complete the full validation matrix, visually inspect representative desktop preview sizes, record exact totals, and stop for project-owner review without beginning Milestone 7.

Validation recorded on 2026-07-17:

- `git diff --check`: passed.
- `npm run typecheck`: passed; Wrangler-generated bindings are current and all strict TypeScript projects compile.
- `npm run lint`: passed with zero warnings.
- `npm run format:check`: passed.
- `npm test`: 24 files passed, 310 tests passed (209 Worker/domain tests and 101 client tests), preserving all 273 accepted Milestone 5 tests and adding 37 focused client tests.
- `npm run build`: passed for Worker and client production environments.
- `npm run check`: passed, including its repeated typecheck, lint, format, 310-test, and production-build stages.
- `npx wrangler check startup`: passed; the generated local CPU profile was removed afterward.
- `npm audit`: passed with 0 vulnerabilities.
- `/__ui-preview` was visually inspected at 1366 × 768 and 1024 × 640 without horizontal overflow or console warnings.
- Expected missing-local-secret warnings remain because no real secrets have been generated or configured.
- `SPEC.md` and dependency manifests were unchanged.
- No final orb/cascade animation, result dialog, Return to Lobby interface, Milestone 7 work, commit, push, deployment, secret operation, or remote-resource operation was performed.

## Milestone 7 — Cascade and orb animation system

Status: **complete; accepted by project owner; committed as `d14de4b — Implement orb rendering and cascade animation`**

- [x] Capture each validated `MOVE_RESOLUTION` with the compatible authoritative board displayed immediately before it, before the expected same-revision final `FULL_SNAPSHOT` can replace that board.
- [x] Keep the latest full snapshot authoritative while maintaining only a temporary match-scoped presentation board during a known move; reconcile to the latest compatible target on completion or cancellation.
- [x] Replace numeric-only occupied-cell markers with accessible CSS radial-gradient sphere formations: stationary one-orb, nested unequal-period two-axis two-orb motion, faster nested three-orb motion, transient critical masses two through four, and a safe invalid-count fallback.
- [x] Add pure non-engine helpers for critical display, exact source departure, server-destination traveller descriptors, concurrent sources, repeated sources, and first-decisive-wave truncation without deriving rules or applying arrivals locally.
- [x] Present each ordered wave as concurrent 50 ms critical pulse, 125 ms linear travel, authoritative atomic arrival, and 35 ms settle, keeping the 210 ms client wave total below the existing 250 ms server allowance.
- [x] Place travelling spheres in a fixed 11 × 6 absolute grid overlay above the wireframe, using whole-cell source/destination displacement and stable move/wave/source/destination contribution keys without layout loops or per-frame React state.
- [x] Stop after rendering the first decisive wave completely, retain its resulting board, and continue using the generic Milestone 6 finished presentation without adding result dialogs or local winner authority.
- [x] Add generation-protected timer cancellation and reconciliation for confirmed End Game, newer revision, match replacement/reset/no-match routing, connection or synchronization loss, terminal transport states, protocol failure, and unmount.
- [x] Bound consumed move IDs per match, ignore duplicates/older revisions/stale matches, reset scope on match replacement, and ensure acknowledgements or turn events cannot trigger animation.
- [x] Respect `prefers-reduced-motion` with live listener cleanup, static stable formations, and shortened 4 ms pulse, 8 ms travel, and 4 ms settle phases that preserve wave order and authoritative arrivals.
- [x] Preserve native disabled board buttons, complete one-based owner/count labels for the currently displayed presentation board, assistive-technology-hidden visual orbs/cues/travellers, visible focus rules, and restrained polite wave status.
- [x] Extend `/__ui-preview` with production-component stable orb, replayable multi-wave/repeated-source, concurrent-source, decisive-wave, reduced-motion, and frozen-finished fixtures that remain fictional and socket/HTTP-free.
- [x] Add deterministic permanent helper, formation, event-capture, sequencing, geometry, decisive-wave, cancellation, stale-scope, reduced-motion, accessibility, and preview-isolation tests while preserving all 310 accepted tests.
- [x] Update README.md, complete the full validation matrix, inspect and remove the startup profile, visually inspect 1366 × 768 and 1024 × 640 previews, and stop the local server.

Validation recorded on 2026-07-17:

- `git diff --check`: passed.
- `npm run typecheck`: passed; Wrangler-generated bindings remain current and all strict TypeScript projects compile.
- `npm run lint`: passed with zero warnings.
- `npm run format:check`: passed.
- `npm test`: 28 files passed, 342 tests passed (209 Worker/domain tests and 133 client tests), preserving the full 310-test Milestone 6 baseline and adding 32 focused client tests.
- `npm run build`: passed for Worker and client production environments.
- `npm run check`: passed, including its repeated typecheck, lint, format, 342-test, and production-build stages.
- `npx wrangler check startup`: passed; the generated 612-byte profile contained three nodes, three samples, and three time deltas, was inspected, and was removed.
- `npm audit`: passed with 0 vulnerabilities.
- `/__ui-preview` was visually inspected at 1366 × 768 and 1024 × 640 with normal and controlled reduced-motion fixtures: formations remained visible, overlap was mild, the fixed-grid traveller geometry aligned cell centres, no horizontal overflow appeared, focus rules remained present, and no console warning appeared. The local server was stopped afterward.
- Expected missing-local-secret warnings remain because no real secrets were generated, written, uploaded, or configured.
- `SPEC.md`, dependency manifests, engine rules, room rules, persistence, authentication, presence, and server authority were unchanged.
- No winner/technical-outcome dialog, Return to Lobby UI, Milestone 8/9 work, commit, push, deployment, secret operation, or remote-resource operation was performed.

Focused Milestone 7 multi-orb pseudo-3D motion corrective pass:

Status: **complete; accepted by project owner; committed as `d14de4b — Implement orb rendering and cascade animation`**

- [x] Re-read `SPEC.md` and `TASKS.md`, inspect the uncommitted Milestone 7 renderer/integration/reduced-motion/preview/test paths, confirm `main` remains at `3ba493a`, and compare the supplied smartphone-game reference frames.
- [x] Replace rigid parent-only two-axis tilting with one explicit independently animated motion wrapper per stable sphere under a perspective-preserving formation container.
- [x] Give the two-orb formation distinct 2.8 s and 3.05 s x/y/z paths, phase offsets, restrained scale/shading, changing overlap, and exchanging apparent depth while retaining a compact centred silhouette.
- [x] Give the three-orb formation three distinct 1.98–2.14 s paths with approximately one-third-cycle phase separation, changing relative x/y/z positions and a faster, more energetic compact rhythm.
- [x] Preserve the stationary one-orb formation, authoritative radial-gradient colour, critical-source cues, cascade travellers, board integration, accessible cell names, safe impossible-count fallback, and finished-state stopping behavior.
- [x] Resolve stopped and `prefers-reduced-motion` sphere wrappers to clear static arrangements with no remaining continuous sphere-level animation.
- [x] Expand the production-component preview gallery with labelled normal-motion and explicit reduced-motion static two-/three-orb formations in multiple player colours while keeping it fictional and network-free.
- [x] Add focused semantic DOM/timing/phase/depth/reduced-motion contracts and retain the existing accessibility, cascade sequencing, reconciliation, cancellation, and stale-scope regressions.
- [x] Tune against live 1366 × 768 and 1024 × 640 previews so individual orbs remain legible through changing overlap, depth ordering exchanges, centred containment, and the existing board wireframe.
- [x] Stop the local preview server and remain within Milestone 7 without changing dependencies, `SPEC.md`, engine/server/protocol behavior, or Milestone 8 scope.

Corrective-pass validation recorded on 2026-07-17:

- `git diff --check`: passed.
- `npm run typecheck`: passed; Wrangler-generated bindings remain current and every strict TypeScript project compiles.
- `npm run lint`: passed with zero warnings.
- `npm run format:check`: passed.
- `npm test`: 28 files passed, 344 tests passed (209 Worker/domain tests and 135 client tests), preserving all 342 reviewed Milestone 7 tests and adding two focused client contracts.
- `npm run build`: passed for Worker and client production environments.
- `npm run check`: passed as the final aggregate gate, including its repeated typecheck, lint, format, 344-test, and production-build stages.
- `npx wrangler check startup`: passed with local Wrangler 4.111.0; the generated `worker-startup.cpuprofile` was removed afterward.
- `npm audit`: passed with 0 vulnerabilities.
- `/__ui-preview` was inspected at approximately 1366 × 768 and 1024 × 640. Normal-motion samples changed each sphere's relative x/y position, inter-sphere distance/overlap, scale/shading, and z ordering; the two-orb silhouette changed orientation and the three-orb silhouette did not retain a rigid triangle. Controlled reduced-motion formations stayed visible with `animation-name: none` and static transforms.
- Both viewport inspections reported `scrollWidth === clientWidth`; the gallery, adjacent cells, focus styling, and wireframe remained readable. The network-free preview regression also asserts that the full preview emits no React console warning or error.
- The temporary local server was stopped and port 5173 was verified to have no remaining listener.
- `SPEC.md`, dependency manifests, engine/server/protocol logic, cascade sequencing, travelling-orb animation, reconciliation/cancellation behavior, and Milestone 8 scope were unchanged.
- No commit, push, deployment, secret operation, or remote-resource operation was performed during the corrective implementation.
- Review decision on 2026-07-17: **Milestone 7 and its focused multi-orb motion corrective pass were accepted by the project owner.**

## Milestone 8 — Administrator controls and exceptional outcomes

Status: **complete; accepted by project owner**

- [x] Preserve the authoritative End Game lifecycle in every running substate, including cascades, guest waits, and administrator elimination, with confirmation, one pending action, immediate presentation cancellation after a successful send, and no optimistic reset or result.
- [x] Add an administrator-only Return to Lobby control for every authoritative finished outcome, one scoped pending action per activation, retry after rejection, and authoritative `ROOM_RESET`/lobby reconciliation without optimistic clearing.
- [x] Make ordinary outcomes guest-safe and expose only a bounded safe code and diagnostic ID through an exact administrator-only full-snapshot field for technical outcomes.
- [x] Add independent exact runtime validation for outcome keys, identifiers, diagnostic consistency, role privacy, hold semantics, and impossible phase/outcome combinations.
- [x] Present authoritative victory, technical draw, and technical error snapshots in focused non-dismissible accessible dialogs, including reconnect, refresh, late-spectator, frozen-board, and eliminated-administrator behavior.
- [x] Allow an ordinary decisive victory wave to finish before showing its dialog while immediately cancelling travellers, cues, timers, and stale callbacks for technical outcomes, aborts, resets, and match replacement.
- [x] Add the persisted `adminHoldExpiresAt` to authenticated full snapshots, retain the running board/substate during holds, disable input, and render a display-only absolute `m:ss` countdown with a neutral zero state and cleanup.
- [x] Preserve administrator reconnection recovery and the authoritative three-minute alarm reset, including idempotent repeated/stale alarm handling, readiness reset, session/identity preservation, and unchanged Playing/Spectating preferences.
- [x] Add exact generic and administrator technical-unavailable bootstrap categories, terminal realtime handling, bounded Retry/Reload behavior, locked controls, and strict session-authorized diagnostic disclosure.
- [x] Extend `/__ui-preview` with all required fictional administrator/guest result, hold, zero-timer, End Game confirmation, and technical-unavailable fixtures using production components without network activity.
- [x] Add focused domain, alarm, WebSocket, protocol/privacy, transport, session, result, action, countdown, animation, accessibility, preview, and lifecycle regressions while preserving the 344-test accepted baseline.
- [x] Update README.md, run the complete validation matrix, visually inspect the required desktop preview sizes and role variants, remove the startup profile, stop the local server, and leave all changes uncommitted for independent review.

Validation recorded on 2026-07-17:

- `npm test`: 30 files passed, 369 tests passed (219 Worker/domain tests and 150 client tests), preserving the complete accepted 344-test Milestone 7 baseline and adding 25 focused Milestone 8 tests.
- `git diff --check`, `npm run typecheck`, `npm run lint`, and `npm run format:check`: passed.
- `npm run build`: passed for Worker and client production environments.
- `npm run check`: passed, including its repeated typecheck, lint, format, 369-test, and production-build stages.
- `npx wrangler check startup`: passed with local Wrangler 4.111.0; the generated `worker-startup.cpuprofile` was removed and final `Test-Path` returned `False`.
- `npm audit`: passed with 0 vulnerabilities.
- `/__ui-preview` was visually inspected at approximately 1366 × 768 and 1024 × 640 across administrator/guest victory, technical draw/error, hold, zero-timer, and confirmation states. Both viewports reported `scrollWidth === clientWidth`, with no horizontal overflow or browser console warning/error. The local server was stopped afterward.
- Expected missing-local-secret warnings remain because no real credentials were generated, written, uploaded, or configured.
- `SPEC.md`, dependency manifests, and engine game rules were unchanged.
- No destructive recovery tooling, Milestone 9 work, commit, push, deployment, secret operation, or remote-resource operation was performed.
- Review decision on 2026-07-17: **Milestone 8 was accepted by the project owner.**

## Milestone 9 — End-to-end testing, hardening, and deployment preparation

### Stage 9A — End-to-end release acceptance and deployment preparation

Status: **implementation complete; awaiting independent review and separate controlled-deployment approval**

- [x] Add exact development pins `@playwright/test` 1.61.1 and `@axe-core/playwright` 4.12.1 with the matching lockfile changes; install Chromium separately through `npm run install:e2e-browser`.
- [x] Add serial Playwright infrastructure with one worker, zero retries, deterministic test-only environment credentials, a unique ignored `.e2e-runtime` persistence directory per run, production `vite build`, Cloudflare-compatible Vite preview, automatic cleanup, and headed/headless commands.
- [x] Exercise the actual Worker, Durable Object, SQLite persistence, static assets, cookies, WebSockets, and isolated Chromium contexts without mocks, production test backdoors, shortened production deadlines, or `.dev.vars` access.
- [x] Cover production `GET /`, `/admin`, direct `/join`, the exact unavailable shell, strict extended-query rejection, security headers, invitation privacy, host-offline behavior, administrator authentication, secure cookies, denial, approval, and the pending-to-approved principal transition.
- [x] Cover lobby roles/readiness, Start Game, the 66-cell 11 × 6 board, runtime-randomized player order and unique validated CSS colours, a legal move/turn progression, a silent opponent-cell activation, late-running spectator admission, same-context restoration, disconnected-current-player waiting, duplicate tabs, administrator hold/recovery, real victory/decisive-wave presentation, Return to Lobby, and the late spectator selecting Playing afterward.
- [x] Cover reduced-motion cascade presentation, End Game during a real cascade, and the unshortened real three-minute administrator-timeout abort. Fail on unexpected browser warnings/page errors and serious or critical axe violations.
- [x] Add practical room-capacity evidence at the authoritative layers: administrator plus seven approved guests occupy all eight positions; an additional pending request consumes no position; acceptance fails while full; removing one lobby guest frees a position; the request can then be accepted. Retain the client regression that disables Accept at capacity. A synthetic same-IP nine-browser flow is intentionally not used because the production admission limiter correctly throttles it.
- [x] Fix the concrete ordinary invitation → pending admission → approved guest WebSocket lifecycle failure with the smallest authenticated-principal transition restart in `useSession`; retain a focused client regression proving the promoted guest connects under the new principal.
- [x] Fix direct clean-join routing so plain `/join` and exact `/join?state=unavailable` serve the generic static application shell without a room lookup, while arbitrary/extended queries retain a generic non-leaking 404. Add permanent Worker regressions for response privacy and lookup independence.
- [x] Fix the real `aria-prohibited-attr` finding by making the match colour bullet decorative (`aria-hidden`) and retaining textual current-turn, connection, administrator, local-user, and elimination indications. Assert unique colours through the validated computed CSS custom property and add a focused semantic regression.
- [x] Retain visible native keyboard focus and test keyboard navigation/activation for administrator login. Verify 1366 × 768 and 1024 × 640 with no horizontal overflow.
- [x] Correct the secret generator guidance while retaining 32-byte/43-character passphrase generation, `sha256-token$1$` hash output, random signing/invitation values, no file writes, and no Wrangler/deployment calls. Clearly keep `ADMIN_PASSPHRASE` owner-held and identify only the three Worker secrets.
- [x] Add a non-deploying release-bundle verifier using explicit Wrangler `deploy --dry-run --outdir`, scan the bundle for test/credential leakage, and clean its ignored temporary directory.
- [x] Create `docs/RELEASE_ACCEPTANCE.md` with honest browser, Worker/domain, client, prior-owner-visual, and remaining manual evidence for SPEC.md section 42.5 and Scenarios A–P.
- [x] Create `docs/DEPLOYMENT.md` with separate local preflight, owner approval, credential generation, optional local configuration, remote secret/version upload, first live deployment, smoke, normal operation, safe observability, and conservative non-destructive rollback gates.
- [x] Update README commands and release/deployment links while preserving the explicit statement that production has not been deployed.
- [x] Preserve the accepted 369-test Milestone 8 baseline and add four focused regressions: one Worker/domain capacity transition and three client principal-transition/in-match-admission contracts. The final unit/integration total is 373 tests in 30 files: 220 Worker/domain and 153 client.
- [x] Keep `SPEC.md` unchanged and perform no commit, push, deployment, credential generation, `.dev.vars` write, secret upload, or remote Cloudflare operation.

Final validation is recorded after the complete Stage 9A matrix below; Stage 9A must not be marked accepted and version one must not be marked deployed without the remaining independent-review and controlled-deployment gates.

Stage 9A final validation recorded on 2026-07-17:

- `git diff --check`, `npm run typecheck`, `npm run lint`, and `npm run format:check`: passed. Wrangler-generated bindings remain current and all strict TypeScript projects compile; ESLint has zero warnings and every checked file is Prettier-clean.
- `npm run test:worker`: 14 files and 220 Worker/domain tests passed in 12.80 s.
- `npm run test:client`: 16 files and 153 client tests passed in 16.99 s.
- `npm test`: all 30 files and 373 tests passed (220 Worker/domain and 153 client); the complete accepted 369-test baseline remains present.
- `npm run test:e2e`: all four serial browser journeys passed in 3.5 minutes with one worker, zero retries, zero skips, and no test left not run. The genuine authoritative three-minute timeout test passed without shortening production behavior.
- Browser acceptance passed at 1366 × 768 and 1024 × 640 with no horizontal overflow, unexpected browser console warning/page error, or serious/critical axe violation. Keyboard focus/activation, reduced motion, computed presentation colours, secure cookies, and the complete SPEC.md 42.5 journey list passed.
- `npm run build`: production Worker and client builds passed; the Worker bundle was 238.96 kB (41.52 kB gzip) and the client JavaScript was 276.31 kB (81.65 kB gzip).
- `npm run check`: passed in 67.9 s, including repeated typecheck, lint, format, 373-test, and production-build stages.
- `npm run check:bundle`: passed in 3.1 s. Wrangler exited at `--dry-run`; two generated bundle files totaling 239,085 bytes were inspected with no test-only credential material, and the temporary directory was removed.
- `npm run check:release`: passed in 280.6 s, including another complete 373-test aggregate, production build, four-journey 3.5-minute browser suite, and non-deploying release-bundle scan.
- `npx wrangler check startup`: passed locally with Wrangler 4.111.0. The 405-byte CPU profile contained two nodes, two samples, and two time deltas totaling 67,120 microseconds; it was inspected, deleted, and confirmed absent.
- `npm audit`: passed with 0 vulnerabilities.
- Final cleanup confirmed no `.e2e-runtime`, `.release-bundle`, `worker-startup.cpuprofile`, real `.dev.vars`, local E2E preview listener, or Playwright Chromium process remained. Successful ignored Playwright HTML/report evidence contains no stale failure trace.
- Expected missing-local-secret warnings document the intended absence of production credentials. No production credential was generated, no secret was uploaded, and no remote Cloudflare command was executed.
- Stage 9A was subsequently committed on `main` as `abc4fbf — Implement end-to-end release hardening`. `SPEC.md` remained unchanged and no deployment or production credential operation occurred.

### Stage 9C1 — First-deployment preflight and operational workflow correction

Status: **production preflight complete; awaiting independent review and explicit Stage 9C2 deployment approval**

- [x] Verify the accepted clean starting state on `main` at `abc4fbf`, with the 373-test/30-file Worker+client baseline and four-test Playwright baseline committed.
- [x] Re-read the complete specification, milestone/release documentation, manifests, Wrangler configuration, secret generator, bundle verifier, ignore policy, and safe local template without changing `SPEC.md`.
- [x] Verify from current official Cloudflare documentation and Wrangler 4.111.0 that `versions upload` cannot create the first version of a nonexistent Worker.
- [x] Verify that a version containing a new Durable Object lifecycle migration cannot be uploaded, the initial `new_sqlite_classes` migration must use `wrangler deploy`, and lifecycle migrations are atomic rather than gradual.
- [x] Verify that `deploy` and `versions upload` accept `--secrets-file`, while `secret put` creates and immediately deploys a version and is unsuitable as a three-command first-provisioning sequence.
- [x] Verify that Workers implementing Durable Objects receive no version preview URL and that rollback is disallowed across a Durable Object lifecycle change.
- [x] Perform only read-only Cloudflare inspection: Wrangler authentication is valid for one owner account; configured Worker name `chain-reaction-omp` returned code 10007 for both deployment and version lists, confirming that no Worker/deployment/version exists for this project.
- [x] Correct `docs/DEPLOYMENT.md` to separate Stage 9C1 from Stage 9C2, define the owner-controlled Google Password Manager ceremony, and require an ignored `.production-secrets.json` containing exactly the three Worker secrets and never `ADMIN_PASSPHRASE`.
- [x] Replace the invalid undeployed-version workflow with one Stage 9C2 operation: `npx wrangler deploy --secrets-file .production-secrets.json --strict --message "Approved first production deployment"` after an immediate explicit owner go/no-go.
- [x] Document the command's remote effects, first-deployment/rollback limitations, minimum-state smoke sequence, invitation-sharing gate, safe logs, and non-destructive defect handling.
- [x] Add `.production-secrets.json` to `.gitignore`; do not create it. Update README with the committed Stage 9A state and the Stage 9C1/9C2 boundary.
- [x] Review the accepted generator and deterministic tests. It still produces independent 32-byte values, a 43-character unpadded base64url passphrase, and the `sha256-token$1$` verifier; it writes no file, invokes no Wrangler command, deploys nothing, and already directs the owner to the runbook, so no generator or test change is needed.
- [x] Record the complete Stage 9C1 local release validation and cleanup results.
- [x] Generate no credentials; create no `.production-secrets.json` or `.dev.vars`; upload no code/assets/secrets; create no Worker/version/deployment; apply no migration; change no route/traffic/observability; create no production Durable Object state; commit and push nothing; do not begin Stage 9C2.

Stage 9C1 validation recorded on 2026-07-17:

- `git diff --check`, `npm run typecheck`, `npm run lint`, and `npm run format:check`: passed. Wrangler-generated bindings remain current, all strict TypeScript projects compile, ESLint has zero warnings, and every checked file is Prettier-clean.
- `npm run test:worker`: 14 files and 220 Worker/domain tests passed in 13.19 s.
- `npm run test:client`: 16 files and 153 client tests passed in 18.71 s.
- `npm test`: all 30 files and 373 tests passed (220 Worker/domain and 153 client) in 34.2 s; no accepted test was removed, skipped, or weakened.
- `npm run test:e2e`: all four serial browser journeys passed in 214 s (reported as 3.5 minutes) with one worker, zero retries, zero skips, and no test left not run. The genuine authoritative three-minute administrator-timeout test passed without shortening production behavior.
- `npm run build`: production Worker and client builds passed in 3.4 s; the Worker bundle was 238.96 kB (41.52 kB gzip) and the client JavaScript was 276.31 kB (81.65 kB gzip).
- `npm run check`: passed in 61.5 s, including repeated typecheck, lint, format, 373-test, and production-build stages.
- `npm run check:bundle`: passed in 3.1 s. Wrangler exited at `--dry-run`; two generated bundle files totaling 239,085 bytes were inspected with no test-only credential material, and the temporary output directory was removed.
- `npm run check:release`: passed in 279.1 s, including another complete 373-test aggregate, production build, four-journey 3.5-minute browser suite, and non-deploying release-bundle scan.
- `npx wrangler check startup`: passed locally with Wrangler 4.111.0. The 405-byte CPU profile contained two nodes and two samples, measured 60.390 ms start-to-end with 60.208 ms of sample deltas, and was inspected, deleted, and confirmed absent.
- `npm audit`: passed with 0 vulnerabilities in 2.3 s.
- Final cleanup confirmed no `.e2e-runtime`, `.release-bundle`, `worker-startup.cpuprofile`, `.production-secrets.json`, real `.dev.vars`, stale failure trace, local E2E preview listener, or Playwright Chromium process remained. The intentional ignored Playwright last-run evidence reports `passed` with no failed tests.
- Expected missing-local-secret warnings document the intended absence of production credentials. No credential generator CLI was run, no production secret file was created, and no remote mutation command was executed.

### Stage 9C2 — Controlled first production deployment and smoke acceptance

Status: **deployed; production smoke passed; awaiting final independent review before invitation sharing**

- [x] Revalidate clean `main` at `eda10c1 — Prepare controlled first deployment`, preserve `SPEC.md`, and confirm the accepted 220 Worker/domain, 153 client, 373 aggregate, and four-journey browser baselines.
- [x] Complete the full pre-deployment gate: 220 Worker/domain tests in 22.56 s, 153 client tests in 28.38 s, 373 aggregate tests in 58.0 s, four Playwright journeys in 228.5 s with the genuine three-minute timeout, production build in 4.4 s, aggregate check in 95.2 s, bundle dry run in 3.4 s, and complete release check in 300.7 s. Startup analysis measured 70.077 ms start-to-end; its profile was deleted. `npm audit` reported zero vulnerabilities.
- [x] Confirm the authenticated owner account and absence of a prior Worker/deployment/version through read-only Wrangler inspection before credential generation.
- [x] Keep credential generation owner-controlled. Validate `.production-secrets.json` without printing values: exactly the three required fields, accepted 58/43/43-character formats, and no `ADMIN_PASSPHRASE`.
- [x] Obtain separate explicit confirmations for credential preparation and immediately before the exact deploy command. No secret value or complete invitation URL entered Codex, Git, documentation, screenshots, or logs.
- [x] Record the first attempt's bounded failure: Wrangler uploaded three reviewed assets, then Cloudflare rejected Worker creation with code 10063 because the account had no `workers.dev` subdomain. Read-only inspection found zero versions and zero deployments, so the command was not blindly rerun.
- [x] After the owner created the account's `workers.dev` subdomain and explicitly approved one retry, deploy commit `eda10c1` on 2026-07-18 (2026-07-17T20:20:26Z) at `https://chain-reaction-omp.dchatterjee1597.workers.dev`.
- [x] Supply `ADMIN_PASSWORD_HASH`, `SESSION_SIGNING_KEY`, and `INVITE_TOKEN` together through the approved secrets file; never upload `ADMIN_PASSPHRASE`. Apply migration tag `v1`, retain `GAME_ROOM`/`GameRoom`, upload the reviewed assets, and enable configured observability.
- [x] Record active version `05e73176-6ed7-4b26-a7b7-e243ec668664` and deployment `a115a9dc-b754-440b-a85f-601bf3a184fa`. Read-only verification found version number 1, one active deployment, 100% traffic, and no generated preview.
- [x] Pass unauthenticated production checks for health, `/`, `/admin`, clean `/join`, exact unavailable state, extended-query rejection, invalid-invitation privacy, security headers, JavaScript/CSS assets, SPA-safe missing-source-map handling, production preview exclusion, zero server errors, and no secret/test marker leakage.
- [x] Pass all 26 owner-operated administrator-and-guest smoke steps: login, private invitation exchange and URL cleaning, admission, synchronized lobby, readiness, Start Game, 11 × 6/66-cell board, randomized order and unique colours, legal move synchronization, same-browser guest and administrator restoration, End Game, lobby reset, Not Ready reset, and clean browser console.
- [x] Confirm through the Cloudflare dashboard that observability is enabled, no unhandled Worker or repeated Durable Object initialization errors occurred, no secret/cookie/invitation material was logged, and diagnostics remained bounded.
- [x] Save the administrator and complete invitation entries privately, delete `.production-secrets.json`, confirm `.dev.vars` absent and the temporary file never tracked, and do not retrieve secrets from Cloudflare.
- [x] Use two deploy attempts in total: one pre-version failure and one explicitly approved successful retry. Create no additional Worker, custom domain, version, or deployment; run no separate secret command; delete or reset no Durable Object/SQLite state; commit and push nothing.

The private invitation may be shared only after final independent review. Stage 9C2 is deployed and smoke-verified but is not yet marked accepted by the project owner.
