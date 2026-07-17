# Chain Reaction OMP

Private, desktop-browser Chain Reaction multiplayer application for Cloudflare Workers. `SPEC.md` is the authoritative product contract; `TASKS.md` tracks implementation progress.

## Project commands

```text
npm run dev          Local Vite + Workers development
npm test             Run the Cloudflare Workers test suite once
npm run test:watch   Run tests in watch mode
npm run typecheck    Check generated bindings and strict TypeScript projects
npm run lint         Run ESLint
npm run format       Format tracked source/configuration files
npm run format:check Check formatting without modifying files
npm run build        Create the production Worker and frontend build
npm run check        Run all non-deployment checks
```

`npm run deploy` exists for the eventual reviewed deployment workflow. Do not run it until the project owner explicitly authorizes deployment.

## Local secrets

Copy `.dev.vars.example` to `.dev.vars` and replace every placeholder when a later milestone needs local authentication. `.dev.vars`, `.env*`, Wrangler state, credentials, and diagnostic exports are ignored. Never commit real secrets.

## Milestone 5 realtime architecture

`GET /api/ws` is the only WebSocket route. The Worker requires a same-origin browser upgrade, verifies the existing HttpOnly signed cookies, and forwards only resolved internal verifiers on a newly constructed Durable Object request. Client identity headers and query parameters are ignored. The Durable Object resolves the verifier against its durable session row before it accepts the socket.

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

Result dialogs, technical-outcome details, Return to Lobby, and the final administrator-disconnection countdown treatment remain deferred to Milestone 8. Browser end-to-end infrastructure, deployment preparation, secrets, and production operations remain deferred to Milestone 9.

## Manual two-browser realtime test

1. Run `npm run generate:secrets`. Save the generated `ADMIN_PASSPHRASE` privately. This command prints values but does not write files, upload secrets, or create Cloudflare resources.
2. Copy `.dev.vars.example` to the ignored `.dev.vars` file and replace its three placeholders with only the generated `ADMIN_PASSWORD_HASH`, `SESSION_SIGNING_KEY`, and `INVITE_TOKEN` values. Never put `ADMIN_PASSPHRASE` in `.dev.vars`.
3. Run `npm run dev` and use the local origin printed by Vite.
4. In a normal browser profile, open `/admin`, sign in with the locally generated administrator passphrase, and confirm the realtime status becomes `Connected`.
5. In another browser profile or private window, open `/join/<locally generated INVITE_TOKEN>`. Do not add a real invitation URL to tracked documentation.
6. Verify host presence changes immediately, submit an admission request, accept or deny it, and confirm both profiles update without the old five-second delay.
7. For an accepted guest, verify roster membership, username, Playing/Spectating role, Ready state, and Start Game update in realtime. After Start Game, confirm the first authoritative full snapshot replaces the synchronization placeholder with the fixed board and sidebar.
8. Close and reopen the guest tab to verify disconnected status, Ready reset, identity restoration, and retention cancellation. Open a second tab with the same approved session to verify the exact duplicate-tab message. Close the administrator tab during a running match, then reopen it to verify hold and restoration behavior.
