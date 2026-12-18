# Project guide

[Play online](https://chain-reaction-omp.dcprojects.workers.dev/) · [Game rules and lobby help](PLAY.md) · [Contributor setup](../CONTRIBUTING.md)

## How the game fits together

The [landing page](../src/client/public/home.tsx) selects solo play or the shared lobby. Solo runs in the browser. Multiplayer uses a same-origin session cookie and a WebSocket to a Cloudflare Worker. Visitors can play without a private invitation.

| If you are changing…                  | Start here                                                 |
| ------------------------------------- | ---------------------------------------------------------- |
| Board geometry, cascades or victory   | [Deterministic engine](../src/engine/README.md)            |
| Lobby controls and match views        | [React multiplayer client](../src/client/public/rooms.tsx) |
| Wire messages and timing constants    | [Shared types](../src/shared/public.ts)                    |
| Challenges, turn rules and reconnects | [Lobby domain](../src/server/public-domain.ts)             |
| Socket handling, storage and alarms   | [PublicLobby](../src/server/public-lobby.ts)               |
| HTTP routing and access checks        | [Worker](../src/server/worker.ts)                          |
| Administrator dashboard               | [Console](../src/client/admin/console.tsx)                 |

The server checks moves against the current match and revision. It saves changed lobby snapshots and sends each connected visitor their view. Durable Object alarms handle timeouts even when nobody sends a move. The separate GameRoom binding serves the original invitation-based game. Historical private-host milestones describe that mode.

## Running and testing changes

Use Node.js 24.13 or later in the 24.x series. Run `npm ci`, then `npm run dev`. Open the URL printed by Vite. To try a challenge, connect from two independent browser profiles.

- Run `npm test` for server and client tests. The [public lobby suite](../tests/server/public.test.ts) covers independent matches, timeouts, capacity and snapshot recovery.
- Run `npm run install:e2e-browser` once before browser tests. Use `npm run test:matrix` to exercise desktop browsers and emulated phones.
- Run `npm run check:release` for the local release checks. The [CI workflow](../.github/workflows/ci.yml) also audits dependencies. Pushing to GitHub does not deploy the Worker.

See [operations](OPERATIONS.md) for limits and monitoring, and the [staging report](STAGING-2026-12-18.md) for the scope of the rehearsal. Keep local credentials and generated bundles out of Git.
