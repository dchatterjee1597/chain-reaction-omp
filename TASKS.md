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

Status: **complete; awaiting project-owner review**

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

Status: **complete; awaiting project-owner review**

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

Status: **not started**

- Implement the authoritative room phases, revisions, participant/match persistence, action idempotency, alarms, diagnostics, and restart-safe state transitions in `GameRoom`.
- Add state-machine and persistence reconstruction tests.

## Milestone 3 — Authentication, invitation, admission, and reconnection

Status: **not started**

- Implement administrator authentication, secure sessions/cookies, invitation exchange, admission approval/denial, username rules, capacity enforcement, rate limits, and same-browser identity restoration.
- Add authentication, origin-validation, session, admission, and duplicate-tab tests.

## Milestone 4 — Join and ready-lobby interfaces

Status: **not started**

- Build the themed guest/admin states, participant roster, role selection, readiness, host-offline/room-full flows, and start prerequisites.
- Add component and lobby-flow tests.

## Milestone 5 — WebSocket synchronization and presence

Status: **not started**

- Implement the versioned runtime-validated protocol, role-specific snapshots, revisions, hibernation attachments, presence/liveness, reconnection, single controlling tabs, and broadcast sequencing.
- Add multi-client WebSocket integration tests.

## Milestone 6 — Main board and sidebar interface

Status: **not started**

- Build the desktop-first 11 × 6 board, turn-order sidebar, spectators, connection/elimination status, administrator controls, accessibility states, and input locking.
- Add UI behaviour tests without optimistic board authority.

## Milestone 7 — Cascade and orb animation system

Status: **not started**

- Implement one-, two-, and three-orb visuals, server-issued wave animation, decisive-wave truncation, cancellation, reconciliation, and reduced-motion behaviour.
- Add deterministic presentation and cancellation tests.

## Milestone 8 — Administrator controls and exceptional outcomes

Status: **not started**

- Complete End Game, Return to Lobby, administrator-disconnect hold/timeout, technical draw/error presentation, diagnostics, and all exceptional reset paths.
- Add tests for aborts during cascades and administrator elimination/disconnection.

## Milestone 9 — End-to-end testing, hardening, and deployment preparation

Status: **not started**

- Implement browser end-to-end coverage for the acceptance scenarios, security/accessibility review, performance checks, startup profiling, production build verification, and deployment runbook.
- Do not create production secrets, remote resources, or deploy without separate explicit project-owner approval.
