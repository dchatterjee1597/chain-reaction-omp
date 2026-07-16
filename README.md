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

## Manual two-browser realtime test

1. Run `npm run generate:secrets`. Save the generated `ADMIN_PASSPHRASE` privately. This command prints values but does not write files, upload secrets, or create Cloudflare resources.
2. Copy `.dev.vars.example` to the ignored `.dev.vars` file and replace its three placeholders with only the generated `ADMIN_PASSWORD_HASH`, `SESSION_SIGNING_KEY`, and `INVITE_TOKEN` values. Never put `ADMIN_PASSPHRASE` in `.dev.vars`.
3. Run `npm run dev` and use the local origin printed by Vite.
4. In a normal browser profile, open `/admin`, sign in with the locally generated administrator passphrase, and confirm the realtime status becomes `Connected`.
5. In another browser profile or private window, open `/join/<locally generated INVITE_TOKEN>`. Do not add a real invitation URL to tracked documentation.
6. Verify host presence changes immediately, submit an admission request, accept or deny it, and confirm both profiles update without the old five-second delay.
7. For an accepted guest, verify roster membership, username, Playing/Spectating role, Ready state, and Start Game update in realtime. The running view must remain the `Match started — game interface pending` placeholder.
8. Close and reopen the guest tab to verify disconnected status, Ready reset, identity restoration, and retention cancellation. Open a second tab with the same approved session to verify the exact duplicate-tab message. Close the administrator tab during a running match, then reopen it to verify hold and restoration behavior.
