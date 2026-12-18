# Chain Reaction OMP

[Play online](https://chain-reaction-omp.dcprojects.workers.dev/) · [Player guide](docs/PLAY.md) · [Project guide](docs/README.md) · [Release checks](https://github.com/dchatterjee1597/chain-reaction-omp/actions/workflows/ci.yml)

Play Chain Reaction against Ion in your browser, or challenge another player and watch live matches from a shared lobby. Public play needs no invitation, account or administrator.

[MIT license](LICENSE) · [Third-party notices](public/notices.txt) · [Privacy](public/privacy.html) · [Contributing](CONTRIBUTING.md)

## Start playing

Use Node.js 24 and run `npm ci` followed by `npm run dev`. Open the local URL printed by Vite. Use separate browser profiles for two players. Public rooms and solo work without private game secrets. Use localhost or HTTPS for the secure multiplayer cookie.

- **Single player** starts immediately at `/#solo`. You move first. Ion evaluates legal cells and simulates bursts to find captures. Refresh restores the moves in the same tab when session storage is available. Restart resets the board and Home clears the save. Solo sends no moves to the server.
- **Ready lobby** at `/#rooms` accepts a temporary nickname or assigns one. Hang out as Not ready, spectate any live game or ready up and challenge another ready player. A challenge expires in 45 seconds. Accepting starts a 1v1 game with a randomly selected first player. Each participant can return independently.
- **Timeouts** apply after 20 idle minutes for readiness and one hour for a lobby seat, with a five-minute warning. A player has five minutes per turn and 90 seconds to return after a detected disconnect. The earlier deadline applies. Timeouts and forfeits award the opponent the game. Results expire after 20 minutes.
- **Administrator** at `/admin` uses the existing private administrator login. Activity updates every 15 seconds. Private hosting is separate at `/private-host`. See [operations](docs/OPERATIONS.md).
- **Guest data** includes a one-day HttpOnly session cookie. The server stores its hash, your temporary public name, presence, room and game state. A second multiplayer tab takes control. Leaving removes the seat, though names in a round remain until that round is cleared. A hash of the connecting IP limits simultaneous sockets. Choose a nickname you are comfortable displaying publicly.
- **Private play** retains the original desktop administrator and invitation routes, with separate credentials and host rules. The remaining milestone notes below describe this private mode unless specified.

The public lobby uses a separate SQLite Durable Object (`PUBLIC_LOBBY`, migration `v2`) and same-origin `POST /api/public` plus WebSocket upgrades on the same path. The initial limits are 12 concurrent matches, 64 seated guests including reservations and spectators, admission thresholds of 96 socket connections overall and 16 per network address. Returning seat holders can reconnect above those socket thresholds. These are configuration choices pending load testing. Production deployment still includes the private routes and their three required secrets.

## Browser checks

Run `npm run test:matrix` for desktop Chromium, Firefox and WebKit plus Chromium and WebKit phone emulation. The matrix uses Wrangler’s local HTTPS server so WebKit can send secure cookies and the Worker sees the correct WebSocket origin. The matrix exercises keyboard or touch input, resizing, solo play, room creation, joining, reconnect and leaving. The longer Chromium acceptance suite also covers the real timeout windows. Physical iOS and Android devices still need manual checks.

## Project commands

```text
npm run dev          Local Vite + Workers development
npm test             Run Worker/domain and client component suites once
npm run test:watch   Run tests in watch mode
npm run install:e2e-browser  Install Chromium, Firefox and WebKit
npm run test:e2e             Run Chromium acceptance tests
npm run test:matrix          Run cross-browser and phone tests over HTTPS
npm run test:e2e:headed      Run the same browser acceptance with visible Chromium
npm run typecheck    Check generated bindings and strict TypeScript projects
npm run lint         Run ESLint
npm run format       Format tracked source/configuration files
npm run format:check Check formatting without modifying files
npm run build        Create the production Worker and frontend build
npm run check        Run all non-deployment checks
npm run check:bundle Verify a local non-deploying Wrangler release bundle
npm run check:release Run checks, browser acceptance, and bundle verification
```

See [`docs/RELEASE_ACCEPTANCE.md`](docs/RELEASE_ACCEPTANCE.md) for the Scenario A–P evidence matrix and [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) for the separately gated controlled-deployment runbook. `npm run deploy` exists for later normal operation; do not use it for the controlled first release. Production credential generation, creation of `.production-secrets.json`, remote upload, the initial Durable Object migration, live deployment, and smoke traffic each require explicit Stage 9C2 project-owner approval.

## Local secrets

Copy `.dev.vars.example` to `.dev.vars` only for an explicitly approved local production-like test and replace every placeholder. Include only `ADMIN_PASSWORD_HASH`, `SESSION_SIGNING_KEY`, and `INVITE_TOKEN`; never include the owner-held `ADMIN_PASSPHRASE`. `.dev.vars`, `.env*`, Wrangler state, credentials, and diagnostic exports are ignored. Never commit real secrets.

Share new links in the form `/join#invite=<token>`. The client clears the fragment and exchanges the token in a same-origin POST body before loading the session. Legacy paths are disabled and may appear in access logs. Replace saved path links when moving to this release. Existing approved cookies remain valid. Lost admission responses from a previous release require a fresh request if the browser never received its cookie.

## Milestone 5 realtime architecture

`GET /api/ws` is the private WebSocket route. The Worker requires a same-origin browser upgrade, verifies the existing HttpOnly signed cookies, and forwards only resolved internal verifiers on a newly constructed Durable Object request. Client identity headers and query parameters are ignored. The Durable Object resolves the verifier against its durable session row before it accepts the socket.

The Durable Object uses the WebSocket Hibernation API (`acceptWebSocket`, event handler methods, tags, and serialized attachments). Its version-one attachment contains only:

- attachment and protocol versions;
- connection, session, and connection-epoch IDs;
- session category and applicable participant or pending-request ID;
- accepted and last-valid-heartbeat timestamps;
- controlling status;
- bounded protocol-violation and message-window counters.

Cookies, browser credentials, credential verifiers, invitation tokens, signing material, and room snapshots are never attached. Role-aware `FULL_SNAPSHOT` construction and all broadcasting are centralized in the Durable Object. Invitation-access snapshots contain exactly `category`, `hostAvailable`, `admissionAvailable`, and `roomFull`; they expose no room phase, roster, pending request, participant identity, or match state. Authoritative mutations are persisted before events are sent.

One healthy controller is allowed per approved participant identity. A duplicate receives `DUPLICATE_SESSION` and is closed without changing presence. A stale controller may be superseded using attachment heartbeat time. Browser heartbeats run every 20 seconds; the initial grace is 30 seconds and the stale threshold is 65 seconds. Heartbeats update only the attachment. The existing single alarm selects the earliest room deadline, security expiry, or socket stale deadline.

Application close codes are stable protocol constants:

| Code | Meaning                                                     |
| ---: | ----------------------------------------------------------- |
| 4000 | Normal client shutdown                                      |
| 4001 | Unauthenticated or expired session                          |
| 4002 | Duplicate active controller                                 |
| 4003 | Protocol mismatch                                           |
| 4004 | Malformed, oversized, binary, or excessive protocol traffic |
| 4005 | Revoked or removed participant                              |
| 4006 | Stale connection                                            |
| 4011 | Server technical-unavailable state                          |

The React client bootstraps from `/api/session`, then hydrates its synchronized store from the first validated `FULL_SNAPSHOT`. The temporary five-second poller stops at that point and never overlaps a healthy socket. A revision gap keeps the healthy socket connected but marks the store as reconciling, sends one snapshot request, and input-locks mutable controls until a validated replacement `FULL_SNAPSHOT` is installed. Socket loss disables mutable controls and uses bounded exponential reconnect with jitter; visibility restoration reconnects immediately.

## Milestone 6 game interface

Authenticated administrator and guest clients render the running or finished match only after a runtime-validated realtime `FULL_SNAPSHOT` supplies the authoritative match. An HTTP session that reports `RUNNING` or `FINISHED` shows a synchronization placeholder until that snapshot arrives; the client never fabricates an empty board or keeps a second board model.

The desktop game view contains a dark fixed-order sidebar and the 11 × 6 board. The sidebar shows the current turn, connection and elimination states, spectators derived from the approved roster, and the administrator-only End Game control during `RUNNING`. Board cells are native buttons with one-based accessible coordinates and occupancy/availability text. A legal-looking activation sends the existing `PLACE_ORB` WebSocket action with the current match ID and turn number, then waits for an authoritative replacement snapshot without locally changing ownership, orb count, turn, elimination, or outcome.

## Milestone 7 orb and cascade presentation

Occupied cells now use CSS radial-gradient spheres. One orb remains stationary. Stable two-orb and three-orb formations place every sphere in its own motion wrapper under a perspective-preserving container, using distinct `translate3d` depth paths, restrained scaling/shading, unequal periods, and phase offsets so relative positions, overlap, and apparent front/back ordering change through each cycle. Two-orb paths run at 2.8 s and 3.05 s; all three-orb paths are faster at 1.98–2.14 s. Stable counts outside one through three fail safely to a bounded marker. Finished matches and reduced-motion rendering keep clear static formations visible while removing all continuous sphere-level gyration.

The realtime transport supplies `MOVE_RESOLUTION` to the session boundary with an explicit reference to the full snapshot displayed immediately before that event. The game presentation controller therefore starts from the pre-move board even when the same-revision final `FULL_SNAPSHOT` arrives in the next message. The full snapshot remains authoritative; the temporary displayed board may lag only while presenting that validated move and reconciles to the latest compatible target afterward.

Every server-issued wave uses a 50 ms concurrent critical pulse, 125 ms linear orthogonal travel, and 35 ms settle interval (210 ms total, below the server's existing 250 ms per-wave allowance). Source departure subtracts only issued critical mass, destinations remain unchanged during travel, and arrival installs `resultingBoardSnapshot` atomically. The first decisive wave truncates later presentation data. Every timer is generation-protected and is cancelled on newer revisions, match replacement/reset, synchronization or connection loss, terminal transport state, confirmed End Game, or unmount. Reconnect and late-join snapshots render their latest board directly without guessed catch-up frames.

`prefers-reduced-motion: reduce` stops continuous two- and three-orb motion and uses 4 ms pulse, 8 ms travel, and 4 ms settle phases while preserving wave order and authoritative arrivals. Board buttons retain one-based owner/count labels, all visual orbs and travellers are assistive-technology-hidden, focus styling remains above stable formations, and a restrained polite wave status is available during presentation.

The development-only `/__ui-preview` route contains a multi-colour stable orb gallery with stationary one-orb, normal-motion two-/three-orb, and explicit reduced-motion static formations, plus fictional replayable two-wave/repeated-source, concurrent-source, decisive-wave, and reduced-motion cascades. It also retains active, waiting, spectator, eliminated/disconnected, administrator-hold, frozen-finished, and administrator-control fixtures. Run `npm run dev`, open the local `/__ui-preview` URL at a desktop viewport, use the local Replay controls, and stop the server when inspection is complete. Preview actions use production presentation components with a no-op controller and make no HTTP or WebSocket request.

## Milestone 8 administrator controls and exceptional outcomes

An authoritative `FINISHED` full snapshot now drives a non-dismissible accessible result dialog. Victory uses the winning match player's immutable `usernameAtStart`; technical draw and technical error use fixed guest-safe explanations. The administrator additionally receives only a bounded safe outcome code and diagnostic ID in an administrator-only snapshot field. Guests and spectators never receive those details or a persisted diagnostic record.

The administrator can Return to Lobby from any finished outcome. The client sends one scoped `ADMIN_RETURN_TO_LOBBY` action and retains the frozen result until the Durable Object broadcasts `ROOM_RESET` and a full lobby snapshot. End Game remains available to the administrator throughout a running match, including cascade resolution and administrator elimination, and uses the same authoritative reset path without creating a result.

A running match retains its board and substate while the administrator is disconnected. Authenticated snapshots carry the persisted absolute hold expiry, and the client renders a display-only `m:ss` countdown without deriving a deadline or resetting the room. Administrator reconnection clears the hold and resumes the same authoritative match; the server's three-minute alarm returns everyone to the lobby if the hold expires. All mutable controls remain locked while held or finished.

Validated persistence quarantine routes to a dedicated technical-unavailable page. A valid active administrator security session may receive the safe code and diagnostic ID; every other session category receives only the generic unavailable state. Realtime closure code 4011 is terminal for the current transport and stops reconnect loops. Retry and Reload re-bootstrap state without reconstructing or destructively resetting the room.

The development-only `/__ui-preview` route includes fictional, socket-free administrator and guest victory, draw, error, hold, zero-countdown, End Game confirmation, and technical-unavailable fixtures using production components. Run `npm run dev`, open `/__ui-preview` at a desktop viewport, and stop the server afterward. Preview controls are local only and the preview makes no HTTP or WebSocket request.

## Milestone 9A release hardening

The serial Playwright release suite builds the production application and runs it through the Cloudflare-compatible Vite preview with a real local Worker, Durable Object, cookies, WebSockets, and isolated Chromium contexts. The runner creates a unique ignored persistence directory for each invocation and removes it afterward. It uses deterministic test-only environment values, excludes the Cloudflare preview copy of `.dev.vars` from build output, and provides no production test backdoor. Browser console warnings/page errors, serious or critical axe findings, horizontal overflow, and acceptance failures fail the run; retries are disabled.

The suite covers production routes and headers, invitation privacy, administrator authentication, denied and approved admissions, lobby/start behavior, a real match/cascade/victory, reconnection and duplicate-tab paths, late spectators, reduced motion, End Game during a cascade, and the unshortened three-minute administrator timeout. Direct `/join` and exact `/join?state=unavailable` serve only the generic static shell; unexpected query parameters retain a generic 404. The release-bundle verifier invokes only Wrangler's local `deploy --dry-run --outdir` path and checks both its output and the full `dist` tree for test credentials and local environment files. Supply local preview secrets through the process environment or use `npm run dev` with `.dev.vars`.

Stage 9A is committed as `abc4fbf — Implement end-to-end release hardening`. Its release commands remain local-only and create no production credential, remote secret, Worker version, traffic change, or Cloudflare production state. The later controlled Stage 9C2 deployment is recorded below.

## Stage 9C1 production preflight

Stage 9C1 is documentation, local release validation, and read-only Cloudflare inspection only. Current Cloudflare behavior requires a new Worker to be created with `wrangler deploy`, and a version containing the accepted initial Durable Object lifecycle migration cannot be created with `wrangler versions upload`. Durable Object Workers also receive no version preview URL.

The separately gated Stage 9C2 plan therefore used an explicitly approved `wrangler deploy --secrets-file .production-secrets.json --strict` operation to upload the reviewed code/assets and all three Worker secrets together, create the first deployment, apply the atomic migration, and enable live `workers.dev` traffic. Stage 9C1 itself generated no credential and performed no remote mutation.

## Stage 9C2 production deployment

Commit `eda10c1 — Prepare controlled first deployment` is deployed at [https://chain-reaction-omp.dchatterjee1597.workers.dev](https://chain-reaction-omp.dchatterjee1597.workers.dev). The normal administrator entry point is [https://chain-reaction-omp.dchatterjee1597.workers.dev/admin](https://chain-reaction-omp.dchatterjee1597.workers.dev/admin).

Normal game operation requires no terminal command. The administrator credential and complete invitation URL remain private password-manager material and must never enter source control, documentation, logs, screenshots, or chat. Do not deploy during an active match. Future releases require the same local validation, independent review, Durable Object migration compatibility review, and explicit production approval. The first production smoke passed, but the private invitation must not be shared until the final independent review is complete.

## Manual two-browser realtime test

This is a local development procedure, not Stage 9C1 and not a substitute for the Stage 9C2 ceremony. Do not run the production-quality generator until the owner explicitly authorizes credential generation.

1. Run `npm run generate:secrets`. Save the generated `ADMIN_PASSPHRASE` privately. This command prints values but does not write files, upload secrets, or create Cloudflare resources.
2. Copy `.dev.vars.example` to the ignored `.dev.vars` file and replace its three placeholders with only the generated `ADMIN_PASSWORD_HASH`, `SESSION_SIGNING_KEY`, and `INVITE_TOKEN` values. Never put `ADMIN_PASSPHRASE` in `.dev.vars`.
3. Run `npm run dev` and use the local origin printed by Vite.
4. In a normal browser profile, open `/admin`, sign in with the locally generated administrator passphrase, and confirm the realtime status becomes `Connected`.
5. In another browser profile or private window, open `/join#invite=<locally generated INVITE_TOKEN>`. Do not add a real invitation URL to tracked documentation.
6. Verify host presence changes immediately, submit an admission request, accept or deny it, and confirm both profiles update without the old five-second delay.
7. For an accepted guest, verify roster membership, username, Playing/Spectating role, Ready state, and Start Game update in realtime. After Start Game, confirm the first authoritative full snapshot replaces the synchronization placeholder with the fixed board and sidebar.
8. Close and reopen the guest tab to verify disconnected status, Ready reset, identity restoration, and retention cancellation. Open a second tab with the same approved session to verify the exact duplicate-tab message. Close the administrator tab during a running match, then reopen it to verify hold and restoration behavior.
