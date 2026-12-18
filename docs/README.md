# Project guide

[Overview](../README.md) · [How to play](PLAY.md) · [Development and tests](../CONTRIBUTING.md) · [Hosting](DEPLOYMENT.md) · [Operations](OPERATIONS.md)

## From a move to a cascade

The [engine](../src/engine/README.md) takes the current board, player and cell coordinates. It returns a new state and an ordered sequence of cascade waves for a legal move. The same rules run in the browser for solo play and on the server for multiplayer.

| Feature                         | Where to start                                    |
| ------------------------------- | ------------------------------------------------- |
| Landing page and mode selection | [Home](../src/client/public/home.tsx)             |
| Ion’s move selection            | [Solo](../src/client/public/solo.ts)              |
| Challenges and spectating       | [Lobby interface](../src/client/public/rooms.tsx) |
| Public game board               | [Match view](../src/client/public/match.tsx)      |
| Messages, timers and capacity   | [Shared definitions](../src/shared/public.ts)     |
| HTTP routes and access checks   | [Worker](../src/server/worker.ts)                 |
| Activity dashboard              | [Admin console](../src/client/admin/console.tsx)  |

## Multiplayer state

**Public lobby.** The browser starts a session with `POST /api/public` and opens a WebSocket on the same path. The [lobby rules](../src/server/public-domain.ts) check turns and match revisions. [PublicLobby](../src/server/public-lobby.ts) saves changed snapshots, sends each visitor their view and schedules alarms for deadlines. A player who reconnects in the same browser profile can resume while their seat is reserved.

**Private games.** [GameRoom](../src/server/room/README.md) manages invitations, admission, the roster and the match separately from the public lobby. The [security module](../src/server/security/README.md) handles credentials, cookies and rate limits. Both rooms use SQLite-backed Durable Objects with separate storage.
