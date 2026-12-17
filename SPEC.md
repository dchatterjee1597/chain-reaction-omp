# Chain Reaction Online Multiplayer — Product and Technical Specification

**Document:** `SPEC.md`  
**Version:** 1.0.0  
**Status:** Approved baseline for implementation  
**Date:** 2026-07-16  
**Working project name:** Chain Reaction OMP  
**Existing local project directory:** `C:\Users\user\Documents\code\chain-reaction-omp`

---

## Public and solo extension

The current landing page offers public rooms and local single player as described in [Start playing](README.md#start-playing). These modes supersede the original private-only landing, desktop restriction and single-room assumption for public visitors. The version-one administrator, invitation, host hold, approval and private WebSocket requirements below continue to apply to the private room. Public games use the same board and move resolver, independent room membership, one shared ready lobby, accepted 1v1 challenges, random first turns and forfeits. Solo uses the same engine locally. No production migration is implied by this change.

## 1. Authority and change control

This document is the authoritative product and technical contract for version one of Chain Reaction OMP.

Implementation agents and contributors MUST:

- Read this file before planning or changing application code.
- Treat the requirements marked **MUST** or **MUST NOT** as mandatory.
- Treat requirements marked **SHOULD** or **SHOULD NOT** as strong defaults that may be changed only for a documented technical reason.
- Treat requirements marked **MAY** as optional.
- Not modify this file unless the project owner explicitly requests a specification change.
- Record implementation work and milestone progress in `TASKS.md`, not in this document.
- Stop and report any genuine contradiction or blocker rather than silently redefining a requirement.

Visual timing constants and minor spacing values may be tuned during implementation without changing this document, provided the stated behaviour and visual intent remain intact.

---

## 2. Product summary

Chain Reaction OMP is a private, desktop-browser, real-time multiplayer implementation of the turn-based strategy game commonly known as Chain Reaction.

The project owner is also the sole runtime administrator and must be an active player at the start of every match. Friends join through a private invitation URL, submit a username, receive individual approval from the administrator, enter a ready lobby, and then participate as players or spectators.

The application is distributed as a hosted website. Guests MUST NOT need to install an executable, extract a ZIP archive, install Node.js, or run local commands.

The application has one permanent private room and supports only one match at a time.

---

## 3. Version-one goals

Version one MUST provide:

1. A permanent private website hosted on Cloudflare's `workers.dev` infrastructure without requiring a purchased domain.
2. A secure administrator login at an application route under the same website.
3. A private invitation URL for guests.
4. Host-presence gating: new admission requests are possible only while the administrator is connected.
5. Individual administrator approval or denial of each guest admission request.
6. A ready lobby supporting player and spectator roles.
7. A maximum of eight admitted participants in the room, including the administrator.
8. A fixed 11-column by 6-row game board.
9. Two to eight active players per match, including the administrator.
10. Server-randomized turn order and server-randomized unique player colours.
11. Server-authoritative game rules, cascades, elimination, victory, and turn progression.
12. Real-time synchronization over WebSockets.
13. Same-browser reconnection to the current lobby or match state.
14. Spectating for participants admitted after a match has begun or those who elect to spectate.
15. The administrator's ability to abort a running match at any time.
16. A coherent dark visual theme across the join, lobby, and game interfaces.
17. Animated two-orb and three-orb formations and animated cascade propagation.
18. Deterministic game-engine tests and multiplayer integration tests.
19. Deployment through Wrangler only after explicit approval from the project owner.

---

## 4. Explicit non-goals for version one

Version one MUST NOT include:

- Native desktop or mobile applications.
- An `.exe` distribution.
- Guaranteed mobile-browser support.
- A custom purchased domain.
- Multiple rooms or room creation.
- Public matchmaking or room discovery.
- Public user accounts.
- Social login.
- Cross-device identity recovery.
- Passwords for guest players.
- In-game text chat.
- Voice chat.
- Computer-controlled players or bots.
- Matchmaking ratings, leaderboards, achievements, or persistent public statistics.
- Replays.
- Undo or rollback of legal moves.
- A turn timer.
- An administrator-controlled turn order.
- An administrator-controlled colour assignment.
- Configurable board size.
- The proposed 16-column by 9-row board.
- Sound effects or music.
- Cloudflare dashboard controls for starting or ending individual matches.
- Automatic continuation after the administrator has been disconnected for more than three minutes.
- Automatic removal or AI takeover of a player during a running match.

These items may be reconsidered only after the version-one core is stable.

---

## 5. Terminology

### 5.1 Participant

An approved human browser session occupying one of the room's eight total positions. The administrator is also a participant.

### 5.2 Administrator

The project owner. There is exactly one administrator identity. The administrator authenticates through `/admin`, must occupy an active player position at match start, and retains administrative controls even after elimination.

### 5.3 Guest

Any non-administrator participant.

### 5.4 Active player

A participant selected as **Playing** for the current match and included in its randomized turn order.

### 5.5 Spectator

An admitted participant who is not an active player in the current match. A spectator receives all authoritative state and animations but cannot make moves.

### 5.6 Cell ownership

A cell is either vacant or owned by exactly one active player. Ownership is represented by a stable player identifier, not by username or colour.

### 5.7 Orb count

The current number of orbs held in a cell.

### 5.8 Critical mass

The number of orthogonally adjacent cells. A cell becomes unstable when its orb count is greater than or equal to its critical mass.

### 5.9 Stable capacity

The greatest orb count the cell can hold without becoming unstable.

```text
stableCapacity = criticalMass - 1
```

### 5.10 Wave

A deterministic, simultaneous set of unstable source cells resolved together during a cascade.

### 5.11 Match

One game beginning when the administrator presses **Start Game** and ending through victory, technical draw, technical error, administrator abort, or administrator-disconnection timeout.

### 5.12 Room

The single persistent private lobby and match context coordinated by one Durable Object.

---

## 6. Product limits

```text
Permanent rooms:                    1
Simultaneous matches:               1
Maximum admitted participants:      8 total
Administrator positions:            1 of the 8 total
Active players per match:           2–8
Spectators during a match:           0 to (8 minus active-player count)
Board dimensions:                   11 columns × 6 rows
Mobile support:                     Not guaranteed
Cross-device reconnection:          Not supported in v1
```

Pending admission requests do not count toward the eight-participant cap. An accepted participant counts immediately.

The administrator always consumes one of the eight room positions.

---

## 7. Operational model

### 7.1 Permanent availability

The deployed website is permanently reachable at a Cloudflare-assigned `workers.dev` URL. The project owner does not manually start a cloud server before each play session.

Cloudflare may activate, evict, or hibernate runtime instances as required. Durable room state MUST survive runtime eviction.

### 7.2 Starting a play session

The administrator starts a social play session by:

1. Visiting the application's `/admin` browser route.
2. Authenticating with the administrator passphrase if no valid administrator session exists.
3. Connecting to the permanent room.
4. Approving guest requests.
5. Waiting until all lobby prerequisites are satisfied.
6. Pressing **Start Game**.

No Cloudflare dashboard action or command-line command is required to start an individual match.

### 7.3 Ending a play session

A match ends through one of the defined outcomes. The administrator controls return to the lobby through the application UI.

Cloudflare dashboard and Wrangler are used only for deployment, configuration, secrets, observability, and diagnostics—not normal match administration.

---

## 8. Required technology and hosting architecture

### 8.1 Application stack

The implementation MUST use:

- React.
- TypeScript with strict compiler settings.
- Vite.
- The current official Cloudflare Vite integration for Workers.
- A Cloudflare Worker serving both frontend assets and backend HTTP routes.
- One SQLite-backed Cloudflare Durable Object class named `GameRoom` or a clearly equivalent name.
- A Durable Object binding named `GAME_ROOM` or a clearly equivalent documented name.
- A `new_sqlite_classes` Durable Object migration for the initial class.
- Cloudflare Durable Object WebSocket Hibernation APIs.
- Wrangler for local development and deployment.

### 8.2 One authoritative Durable Object

The Worker MUST route all room operations to one named Durable Object instance, created from a stable name such as:

```text
primary-room-v1
```

The Durable Object is the authoritative source for:

- Administrator presence.
- Guest presence.
- Pending admission requests.
- Approved participant records.
- Lobby roles and readiness.
- Username uniqueness.
- Match initialization.
- Turn order.
- Colour assignment.
- Board state.
- Turn validation.
- Cascade calculation.
- Elimination.
- Victory.
- Match outcomes.
- Reconnection.
- State revision ordering.
- Broadcasting updates.

### 8.3 Client responsibilities

Browser clients are responsible for:

- Rendering the current authoritative state.
- Collecting permitted user input.
- Sending attempted actions.
- Rendering orb formations.
- Rendering cascade animations from server-issued events.
- Displaying connection and error states.
- Reconciling to server snapshots.

The client MUST NOT be authoritative for any rule or state transition.

### 8.4 Server-authoritative actions

A move request from a client contains only intent, for example:

```json
{
  "type": "PLACE_ORB",
  "matchId": "…",
  "turnNumber": 17,
  "row": 3,
  "column": 5,
  "clientActionId": "…"
}
```

The client MUST NOT claim captures, eliminations, winner identity, resulting board state, or turn advancement.

### 8.5 Static assets and API origin

Frontend assets, HTTP APIs, and WebSocket upgrades SHOULD share the same origin. This avoids unnecessary cross-origin configuration and simplifies secure cookies.

---

## 9. Application routes

Exact internal naming may vary slightly, but the following behaviour MUST exist.

### 9.1 Browser routes

```text
/                         Generic private-game landing page
/admin                    Administrator login or administrator application view
/join/:inviteToken        Guest invitation-token exchange route
/join                     Clean guest join, waiting, lobby, spectator, or game view
```

The React application MAY use a single shell and route state internally, but direct navigation and refresh MUST work.

### 9.2 HTTP API routes

At minimum:

```text
/api/health               Non-sensitive service health response
/api/admin/login          Administrator authentication
/api/admin/logout         Administrator session invalidation
/api/session              Current sanitized session summary
/api/ws                   WebSocket upgrade route
```

Token exchange may be implemented in the `/join/:inviteToken` route itself or a dedicated API route.

### 9.3 Meaning of `/admin`

`/admin` is a bespoke route on the game website. It is not a Cloudflare dashboard URL.

After authentication, the administrator view exposes:

- Administrator room connection.
- Pending guest requests.
- Accept and Deny actions.
- Approved participant roster.
- Lobby prerequisites.
- Start Game.
- End Game during a running match.
- Return to Lobby after a concluded match.
- Participant removal in the lobby.
- Connection status and technical outcome details.

---

## 10. Required secrets and configuration

Production secrets MUST be stored as Cloudflare Worker secrets and MUST NOT be committed to Git.

Required logical secrets:

```text
ADMIN_PASSWORD_HASH
SESSION_SIGNING_KEY
INVITE_TOKEN
```

The implementation MAY add a separate cookie-encryption key or diagnostic-salt secret if justified.

### 10.1 Local development

Development-only values MUST be stored in `.dev.vars` or the current recommended Cloudflare local-secret mechanism.

The repository MUST contain a safe template such as `.dev.vars.example` containing names and instructions but no real secret values.

The following MUST be ignored by Git:

- `.dev.vars`
- `.env`
- `.env.*` except explicitly safe examples
- Wrangler credential files
- generated secrets
- diagnostic exports containing session data

### 10.2 Secret-generation tooling

The repository SHOULD contain a local script that:

- Generates a cryptographically random 32-byte administrator passphrase, displays it as 43-character unpadded base64url user-held credential material, and instructs the owner to save it only in a password manager.
- Produces `ADMIN_PASSWORD_HASH` as a versioned SHA-256 digest record for that generated administrator passphrase.
- Generates a cryptographically random session-signing key.
- Generates a cryptographically random invitation token.
- Prints clear instructions without writing production values into tracked files, `.dev.vars`, or Cloudflare configuration.

The generated administrator passphrase MUST NOT be uploaded through Wrangler, stored in `.dev.vars`, persisted by the application, or logged. Only its versioned digest record is supplied to the Worker as `ADMIN_PASSWORD_HASH`.

The script MUST NOT silently deploy or upload secrets.

---

## 11. Security model

### 11.1 Administrator authentication

The administrator logs in at `/admin` with a passphrase.

The server MUST:

- Verify the passphrase against `ADMIN_PASSWORD_HASH`.
- Accept only the generated 43-character unpadded base64url administrator credential representing 32 random bytes, not an arbitrary short or memorable password.
- Compute its SHA-256 digest and verify the versioned `sha256-token$1$<base64url-encoded-32-byte-digest>` record stored in `ADMIN_PASSWORD_HASH`.
- Compare the fixed-size credential digest safely with a timing-resistant byte comparison.
- Rate-limit failed login attempts.
- Return generic login failure messages.
- Create an administrator session only after successful verification.

The administrator session cookie MUST be:

```text
HttpOnly
Secure
SameSite=Strict
Path=/
Maximum age: 12 hours
```

The administrator MUST be reauthenticated after expiry or explicit logout.

Every administrator WebSocket action MUST be authorized server-side. Hiding controls in React is not authorization.

### 11.2 Guest invitation token

Friends receive a URL resembling:

```text
https://<worker-name>.<account-subdomain>.workers.dev/join#invite=<long-random-token>
```

Possession of the token allows access to the guest admission flow, not automatic room entry.

The client clears the fragment before exchanging the token via same-origin `POST /api/invitations/exchange`. The legacy path route remains available for existing links and SHOULD:

1. Validate the token server-side.
2. Set a short-lived, secure invitation-access cookie or equivalent server-verified state.
3. Redirect to the clean `/join` route so the long token is removed from the visible address bar.

Invalid tokens MUST reveal no room information beyond a generic unavailable or invalid invitation message.

The application SHOULD send a restrictive `Referrer-Policy`, preferably `no-referrer`.

### 11.3 Guest participant session

After approval, the guest receives an opaque, random session credential stored in a secure cookie.

The guest session cookie MUST be:

```text
HttpOnly
Secure
SameSite=Strict
Path=/
Maximum age: 30 days
```

The server SHOULD store only a cryptographic hash of opaque guest session tokens.

A username MUST NOT serve as proof of identity.

### 11.4 Origin and request validation

The server MUST:

- Validate the `Origin` header for state-changing HTTP requests and WebSocket upgrades.
- Reject cross-origin WebSocket upgrades.
- Use same-site cookies.
- Treat all client payloads as untrusted.
- Validate message type, schema, bounds, role, room phase, match ID, and turn number.
- Render usernames as text, never HTML.
- Avoid logging secrets, invitation tokens, raw session tokens, or administrator passphrases.

### 11.5 Username normalization and safety

Usernames MUST:

- Contain 1–20 visible characters after trimming.
- Be normalized consistently before storage and comparison.
- Reject control characters and bidirectional text-control characters.
- Be rendered only as escaped text.
- Be unique case-insensitively within the approved room roster.

A recommended uniqueness key is a trimmed Unicode-normalized form converted to a consistent lower-case representation.

### 11.6 Rate limits

At minimum, rate-limit:

- Administrator login failures.
- Guest admission submissions.
- Repeated denied resubmissions.
- Malformed or excessive WebSocket messages.

Exact thresholds may be implementation constants, but normal use by a small friend group MUST not trigger them.

---

## 12. Identity and connection model

### 12.1 Stable identifiers

The server MUST use opaque stable identifiers for:

- Participant ID.
- Session ID.
- Match ID.
- Move ID.
- Client action ID.
- Diagnostic record ID.

Username and colour are mutable presentation properties and MUST NOT be used as primary identity keys.

### 12.2 Same-browser reconnection

An approved participant reopening the game in the same browser profile with the same site cookies MUST reconnect to their prior identity and current room state.

Automatic reconnection is not guaranteed after:

- Changing browser.
- Changing browser profile.
- Changing device.
- Opening an incognito or private window.
- Clearing site data.
- Blocking cookies.

If the credential is unavailable or invalid, the user must submit a new admission request.

### 12.3 Single controlling tab

One participant session may have only one controlling WebSocket connection.

If a second active tab opens with the same valid participant session while the first connection is healthy, the second tab MUST show:

```text
This game session is already open in another tab.
```

It MUST NOT gain board control.

A genuinely stale first connection may be replaced after server-side liveness determination.

### 12.4 Reconnection snapshot

On reconnect, the server MUST send a full sanitized authoritative snapshot appropriate to the participant's role.

A client reconnecting during an ongoing cascade:

- MUST NOT attempt to reconstruct already elapsed animation frames.
- MAY skip the in-progress animation.
- MUST render the latest authoritative board snapshot supplied by the server.
- MUST remain input-locked until the server announces the next actionable state or match outcome.

---

## 13. Host-presence gate

### 13.1 Administrator offline while no match is running

When no administrator WebSocket is connected:

- The website remains reachable.
- A valid invitation link may load the themed landing page.
- The page MUST display that the host is currently offline.
- New admission requests MUST be disabled.
- Previously approved guests MAY reconnect to their identity but MUST NOT receive an operational lobby with editable controls.
- No match can begin.

When the administrator reconnects, approved participants may return to the operational lobby without reapproval if their sessions remain valid.

### 13.2 Administrator presence definition

The administrator counts as connected only while an authenticated administrator WebSocket is active and accepted by the room.

Possession of a non-expired browser cookie alone does not count as live presence.

---

## 14. Room phases and state machine

### 14.1 Top-level phases

```text
LOBBY
RUNNING
FINISHED
```

Pending admission is a participant/request status, not a top-level room phase.

### 14.2 Running substates

```text
RUNNING.AWAITING_INPUT
RUNNING.RESOLVING_CASCADE
```

No third ordinary running substate is required.

### 14.3 Valid principal transitions

```text
LOBBY
  -- administrator START_GAME --> RUNNING.AWAITING_INPUT

RUNNING.AWAITING_INPUT
  -- valid PLACE_ORB --> RUNNING.RESOLVING_CASCADE

RUNNING.RESOLVING_CASCADE
  -- stable non-terminal result --> RUNNING.AWAITING_INPUT
  -- decisive victory --> FINISHED
  -- technical draw --> FINISHED
  -- technical error --> FINISHED

RUNNING.*
  -- administrator END_GAME --> LOBBY
  -- administrator disconnect timeout --> LOBBY

FINISHED
  -- administrator RETURN_TO_LOBBY --> LOBBY
```

### 14.4 Connection holds are conditions

Waiting for a disconnected current player remains `RUNNING.AWAITING_INPUT` with a connection condition.

Waiting for the administrator to reconnect is an overriding administrative hold. It does not redefine the underlying match substate.

### 14.5 Monotonic room revision

Every authoritative room mutation MUST increment a monotonic `roomRevision` or equivalent value.

Every server snapshot and state-changing event MUST include the revision so clients can reject stale messages and reconcile ordering.

---

## 15. Admission flow

### 15.1 New guest flow

1. Guest opens the valid private invitation URL.
2. Token is validated and exchanged for clean join access.
3. If the administrator is offline, the guest sees the host-offline state.
4. If the room is full, the guest sees a room-full state.
5. Otherwise the guest enters a proposed username.
6. The client submits an admission request.
7. The guest sees an unambiguous waiting state.
8. The administrator receives an Accept/Deny prompt containing the proposed username.
9. On acceptance, the server creates a participant identity and secure session.
10. On denial, the guest sees that the request was denied.

### 15.2 Capacity rules

- Pending requests do not count toward the cap.
- Accepted participants count immediately.
- The Accept control MUST be disabled or rejected when the eight-participant cap has been reached.
- A ninth accepted participant is impossible.

### 15.3 Accepted role

If accepted while the room is in `LOBBY`, the participant enters with:

```text
Role: Playing
Ready: false
```

If accepted while a match is `RUNNING`, the participant enters as a spectator and cannot become an active player until a later lobby.

If accepted while the room is `FINISHED`, the participant enters as a spectator until the administrator returns the room to `LOBBY`.

### 15.4 Pending request expiry

Pending requests SHOULD expire after ten minutes or when their requesting browser disconnects for a sustained period. Expiry MUST NOT consume room capacity.

### 15.5 Administrator removal

In `LOBBY`, the administrator MUST be able to remove a guest from the approved roster.

Removal MUST:

- Free the room position.
- Invalidate that guest's participant session.
- Disconnect active sockets for that identity.
- Require a new admission request for future entry.

The administrator cannot remove themself.

During `RUNNING`, individual participant removal is not supported; the administrator may use **End Game**.

---

## 16. Lobby behaviour

### 16.1 Lobby sections

The lobby MUST clearly show:

- Approved participants.
- Each participant's username.
- Playing or Spectating role for the next match.
- Ready or Not Ready state for prospective players.
- Connected or Disconnected state.
- Administrator identity.
- Pending admission requests in the administrator view.
- Game-start prerequisite list.
- Start Game control in the administrator view.

### 16.2 Roles for next match

Each non-administrator participant may choose:

```text
Playing
Spectating
```

The administrator's role is locked to `Playing`.

Changing role MUST reset that participant's Ready state to false.

A spectator does not block match start and does not need a Ready control.

### 16.3 Username editing

Approved participants may edit their usernames only in `LOBBY`.

Editing a username MUST:

- Revalidate normalization and length.
- Revalidate case-insensitive uniqueness.
- Reset that participant's Ready state to false.

Username editing is disabled in `RUNNING` and `FINISHED`.

### 16.4 Ready state

Only participants whose role is `Playing` may set Ready.

A playing participant who disconnects in `LOBBY` MUST automatically become Not Ready.

### 16.5 Game-start prerequisites

The lobby MUST show a short vertical checklist. Every item begins with a red cross and becomes a green tick when satisfied.

The required items are:

```text
Admin is connected and ready to play
2–8 participants are selected to play
All usernames are unique
All selected players are ready
```

The Start Game control MUST remain disabled unless every item is green.

### 16.6 Start Game authorization

Only the authenticated administrator may start a match.

A server-side Start Game request MUST revalidate every prerequisite, regardless of client button state.

### 16.7 Lobby disconnection retention

A disconnected non-administrator participant in `LOBBY` retains their approved position for ten minutes.

- Reconnection with the same valid browser session cancels removal.
- Expiry removes the participant and invalidates the session.
- The disconnected participant is Not Ready during the grace period.

The administrator is not removed by this rule.

---

## 17. Match initialization

When Start Game is accepted, the server MUST atomically:

1. Create a new match ID.
2. Select all lobby participants whose role is `Playing`.
3. Verify that the administrator is included.
4. Verify that player count is between two and eight.
5. Create an empty 11 × 6 board.
6. Randomize active-player turn order using a cryptographically secure unbiased shuffle.
7. Randomize assignment of unique colours from the fixed version-one palette using an independent cryptographically secure unbiased shuffle.
8. Reset all active players to `hasCompletedFirstMove = false`.
9. Reset all active players to `eliminated = false`.
10. Set the first active player from randomized order.
11. Set turn number to one.
12. Set phase to `RUNNING.AWAITING_INPUT`.
13. Persist the complete initialized state.
14. Broadcast a full Game Started snapshot.

The administrator has no ability to influence turn order or colour assignment.

Spectators remain connected and receive the same sanitized game state except for controls.

---

## 18. Player colour palette

Version one MUST provide eight fixed, vibrant, visually distinct colours that remain legible on the dark background.

An acceptable initial palette is:

```text
Coral:    #FF5D73
Blue:     #3B82F6
Green:    #22C55E
Yellow:   #FACC15
Violet:   #A855F7
Cyan:     #22D3EE
Orange:   #FB923C
Pink:     #F472B6
```

Minor tuning is allowed if contrast testing reveals a problem.

Colour MUST NOT be the sole indicator of turn, elimination, connection, or role.

Spectators use a neutral grey presentation colour and are never assigned a player colour.

---

## 19. Board model

### 19.1 Dimensions and coordinates

```text
Columns: 11
Rows:     6
Column indices: 0–10
Row indices:    0–5
Total cells:    66
```

Cells MUST be visually square.

### 19.2 Cell data

The logical cell model MUST contain only mutable state that is genuinely needed, for example:

```ts
type Cell = {
  ownerPlayerId: string | null;
  orbCount: number;
};
```

Critical mass and stable capacity SHOULD be derived from coordinates and board dimensions rather than stored redundantly.

### 19.3 Orthogonal adjacency

Only orthogonal neighbours count:

- Up.
- Right.
- Down.
- Left.

Diagonal cells are never adjacent for game logic.

### 19.4 Cell classes

| Cell class | Count on 11 × 6 board | Orthogonal neighbours | Critical mass | Maximum stable count |
|---|---:|---:|---:|---:|
| Corner | 4 | 2 | 2 | 1 |
| Non-corner edge | 26 | 3 | 3 | 2 |
| Interior | 36 | 4 | 4 | 3 |

The engine SHOULD compute neighbour count generically rather than hard-code these categories.

### 19.5 Maximum stable total

For the fixed board, the maximum total orb count in a fully stable state is:

```text
4 × 1 + 26 × 2 + 36 × 3 = 164
```

This fact is useful for testing invariants and cascade-safety behaviour.

---

## 20. Legal moves

A placement request is legal only when every condition below is true:

1. Room phase is `RUNNING`.
2. Running substate is `AWAITING_INPUT`.
3. No administrator-disconnection hold is active.
4. Requesting participant is an active player.
5. Requesting player is not eliminated.
6. Requesting player is the current player.
7. Request match ID equals the active match ID.
8. Request turn number equals the server turn number.
9. Requested row and column are in bounds.
10. Target cell is vacant or already owned by the requesting player.
11. The action is not a duplicate of a previously handled client action.

A legal move:

- Adds one orb to the target cell.
- Sets the target owner to the acting player.
- Does not immediately advance the turn if cascade resolution is needed.

### 20.1 Invalid click behaviour

An invalid click on another player's occupied cell MUST produce no visible or audible feedback whatsoever.

Specifically:

- No shake.
- No flash.
- No tooltip.
- No toast.
- No modal.
- No sound.
- No optimistic placement.
- No turn consumption.

The client MAY suppress obviously illegal requests, but the server MUST independently reject them.

---

## 21. Pure deterministic game engine

The rules engine MUST be a pure TypeScript module with no dependency on:

- React.
- DOM APIs.
- Cloudflare bindings.
- WebSocket objects.
- Persistent storage.
- Wall-clock time.
- Randomness after match initialization.

A primary API SHOULD resemble:

```ts
resolveMove(gameState, playerId, row, column): MoveResolution
```

Its return value SHOULD include:

```ts
type MoveResolution = {
  finalState: GameState;
  waves: CascadeWave[];
  eliminatedPlayerIds: string[];
  outcome:
    | { type: "CONTINUE" }
    | { type: "VICTORY"; winnerPlayerId: string }
    | { type: "TECHNICAL_DRAW"; code: "CASCADE_CYCLE_DETECTED" }
    | { type: "TECHNICAL_ERROR"; code: string };
  diagnostics: {
    explosionCount: number;
    waveCount: number;
    preMoveBoardHash: string;
    finalBoardHash: string;
  };
};
```

The same valid input state and move MUST always produce byte-for-byte equivalent logical results after canonical serialization.

---

## 22. Cascade resolution algorithm

### 22.1 Initial placement

For a legal move:

1. Clone or immutably derive the next game state.
2. Add one orb to the selected cell.
3. Set its owner to the acting player.
4. Mark the actor as having completed their first legal move.
5. Identify all unstable cells.

A cell is unstable when:

```text
orbCount >= criticalMass
```

### 22.2 Wave-based resolution

Cascades MUST be resolved in deterministic simultaneous waves.

For each wave:

1. Snapshot the complete current set of unstable cells.
2. Sort source cells canonically, top-to-bottom then left-to-right, for deterministic event serialization.
3. For every source in the wave, subtract its critical mass exactly once.
4. For every source, create one outbound contribution to each orthogonal neighbour.
5. Apply all source subtractions and all outbound contributions atomically for the wave.
6. Every recipient of one or more contributions becomes owned by the acting player.
7. A source retaining a positive count remains owned by the acting player.
8. A source with zero remaining count and no same-wave inbound contribution becomes vacant.
9. Determine the next set of unstable cells from the resulting board.
10. Emit one canonical animation-wave description.
11. Run post-wave elimination and outcome checks.
12. Continue only if the match remains non-terminal and unstable cells remain.

### 22.3 Multiple contributions

A destination cell may receive multiple orbs during one wave. All contributions are accumulated before determining the next unstable set.

### 22.4 Repeated explosions by one cell

If a cell remains unstable after subtracting one critical mass and applying the wave, it MUST appear again in a subsequent wave. It does not explode multiple times within the same wave.

### 22.5 Ownership during a cascade

All outbound orbs in a cascade belong to the player who made the initiating legal move.

Whenever an outbound orb reaches a recipient:

- Existing orbs remain.
- The recipient orb count increases by one per incoming orb.
- The recipient owner becomes the acting player.

The recipient's capacity does not change.

### 22.6 Orb-count invariant

A legal move increases total board orb count by exactly one.

Each explosion conserves total orb count because it subtracts exactly the number of orbs it distributes.

The engine MUST test this invariant after each wave in development and test environments.

### 22.7 No input during resolution

As soon as a legal move is accepted, the match enters `RUNNING.RESOLVING_CASCADE`.

All placement attempts MUST be rejected until resolution presentation completes and the server transitions to the next actionable state.

---

## 23. Opening round, elimination, and victory

### 23.1 Opening-round protection

Elimination and victory checks MUST remain disabled until every starting active player has completed at least one legal move.

The opening round completes immediately after the last starting player completes their first legal move, even if that move produces no explosion.

### 23.2 Elimination

After opening-round protection ends, an active player is eliminated when they own zero orbs on the board after a completed logical resolution step.

Elimination evaluation MUST occur:

- After the initial placement if no cascade wave is required.
- After every completed cascade wave.

Eliminated players:

- Remain in the match roster.
- Retain their assigned colour for historical display.
- Are skipped in turn progression.
- Cannot place orbs.
- Remain able to observe the game.
- Retain administrator controls if the eliminated player is the administrator.

### 23.3 Victory condition

After opening-round protection ends, a decisive victory exists when exactly one non-eliminated active player owns any orbs and no orb belonging to any other active player remains.

The winner does not need to occupy every cell. Vacant cells are irrelevant.

### 23.4 Decisive-cascade truncation

Victory MUST be checked after each complete logical wave, never halfway through a wave.

When a completed wave removes the final opposing colour:

1. That decisive wave remains part of the animation sequence.
2. The server declares the sole remaining owner the winner.
3. Any later unstable cells and unrendered waves are discarded.
4. No attempt is made to reach a naturally stable monochromatic board.
5. The authoritative final board is the board after the decisive completed wave, even if it contains unstable cells.
6. After the decisive wave animation finishes, the match enters `FINISHED` and the winner dialog appears.

### 23.5 Impossible zero-owner result

A valid move cannot normally produce a board with no owner and no orbs. If an engine result contains no eligible owner after a legal move, treat it as a technical engine error.

---

## 24. Turn progression

### 24.1 Fixed order

The randomized starting order remains fixed for the match.

### 24.2 Advancing

After a non-terminal move has fully resolved and its required animation time has elapsed:

1. Move forward through the fixed order.
2. Skip eliminated players.
3. Select the next non-eliminated player.
4. Increment the turn number.
5. Enter `RUNNING.AWAITING_INPUT`.
6. Broadcast the new current player.

### 24.3 Disconnected next player

If the selected current player is disconnected, the match remains `RUNNING.AWAITING_INPUT` and displays:

```text
Waiting for <username> to reconnect…
```

No other player may take the turn.

There is no automatic guest timeout during a running match. The administrator may abort the match.

### 24.4 Visible status

During normal input:

```text
<username>'s turn
```

During cascade presentation:

```text
Resolving cascade…
```

During administrator hold:

```text
Waiting for admin to reconnect…
```

---

## 25. Cascade safety and exceptional outcomes

### 25.1 Rationale

A finite board can enter very large cascades. The engine must also defend against repeating states, malformed persisted data, and implementation defects.

Victory truncation handles the normal terminal case but does not replace defensive safeguards.

### 25.2 Canonical cycle detection

For each move, after every completed non-terminal wave, compute a canonical hash of at least:

- Every cell owner.
- Every cell orb count.
- The next unstable-cell set.
- Acting player ID.

If the same canonical state repeats within the same move, resolution has entered a deterministic cycle.

Outcome:

```text
Type: TECHNICAL_DRAW
Code: CASCADE_CYCLE_DETECTED
```

User-facing text:

```text
This cascade entered a repeating loop.
The match has ended as a technical draw.
```

### 25.3 Hard safety ceilings

Initial version-one limits:

```text
Maximum source-cell explosion events per move: 10,000
Maximum cascade waves per move:                2,000
```

One explosion event means one source cell subtracting one critical mass and emitting to its neighbours.

If either ceiling is exceeded:

```text
Type: TECHNICAL_ERROR
Code: CASCADE_SAFETY_LIMIT_EXCEEDED
```

### 25.4 Technical outcome handling

For technical draw or technical error:

- Stop or discard all pending animations not already completed.
- Reject all board input.
- Do not attempt to resume a partially resolved match.
- Enter `FINISHED`.
- Show a clear neutral dialog to guests.
- Show the internal code and diagnostic ID to the administrator.
- Provide only **Return to Lobby** as the match-management action.

### 25.5 Diagnostic record

Persist a bounded diagnostic record containing:

- Diagnostic ID.
- Match ID.
- Move ID.
- Acting player ID.
- Turn number.
- Outcome code.
- Pre-move board hash.
- Last processed board hash.
- Wave count.
- Explosion count.
- Timestamp.

Do not include raw session tokens, invitation tokens, administrator secrets, or full IP addresses.

The application MAY retain only the most recent 20 exceptional diagnostics.

---

## 26. Server-to-client resolution timing

### 26.1 Authoritative calculation

The server MUST calculate the move and its terminal outcome independently of browser animation timing.

The server SHOULD broadcast:

- Match ID.
- Move ID.
- Acting player.
- Pre-move snapshot or revision.
- Ordered animation waves.
- Final authoritative snapshot.
- Outcome, if any.
- Server timestamp.
- Resolution-end timestamp or duration.

### 26.2 Resolution lock

The server MUST remain in `RESOLVING_CASCADE` until the prescribed presentation interval ends.

A Durable Object alarm or another reliable server-side mechanism SHOULD complete the transition even if no client sends an animation-complete message.

Clients MUST NOT be trusted to advance the turn.

### 26.3 Slow or backgrounded clients

A slow client may finish animation later than others, but it cannot delay or alter authoritative state.

On receiving a newer authoritative snapshot, a client MUST cancel stale animation work and reconcile immediately.

---

## 27. Disconnection behaviour

### 27.1 Guest disconnects during another player's turn

The game continues through connected active players' turns.

When turn progression reaches the disconnected non-eliminated player, the game waits for reconnection as described in Section 24.3.

### 27.2 Guest disconnects during their own turn

The game remains in `RUNNING.AWAITING_INPUT` and waits for them to reconnect. The administrator may abort.

### 27.3 Guest disconnects during a cascade

The server completes authoritative cascade calculation and normal presentation timing.

The game waits only if that participant remains active, non-eliminated, disconnected, and becomes the next current player.

### 27.4 Administrator disconnects during a running match

Administrator disconnection creates an overriding hold immediately.

While the hold is active:

- New board input is rejected.
- An already accepted cascade may finish authoritative calculation.
- Already issued animations may complete.
- Turn advancement may be calculated but no new player input becomes actionable.
- Connected clients see `Waiting for admin to reconnect…`.
- A three-minute server-side timeout begins.

If the administrator reconnects within three minutes:

- Cancel the timeout.
- Restore the same match and underlying substate.
- Broadcast a fresh authoritative snapshot.
- Resume play.

If the administrator does not reconnect within three minutes:

- Abort the match with no winner.
- Clear match-specific state.
- Return connected approved participants to `LOBBY`.
- Set all participants to Not Ready.
- Preserve valid approved sessions.

### 27.5 Administrator elimination

Administrator elimination does not disconnect the administrator, end the match, or remove administrative controls.

The administrator remains an observer with the End Game control until the match concludes.

---

## 28. Administrator controls

### 28.1 Accept and Deny

Available when authenticated and connected. Every action is server-authorized.

### 28.2 Start Game

Available only in `LOBBY` when all prerequisites are satisfied.

### 28.3 End Game

A large red **End Game** button MUST be visible to the administrator throughout `RUNNING`, including:

- `AWAITING_INPUT`.
- `RESOLVING_CASCADE`.
- After the administrator has been eliminated.
- While waiting for a disconnected guest.

Pressing it MUST show one confirmation:

```text
End the current game for everyone?
[Cancel] [End Game]
```

Confirming End Game MUST:

- Abort immediately.
- Produce no winner.
- Cancel pending client animations.
- Invalidate pending move-resolution events through a new room revision or match epoch.
- Clear the board and match state.
- Return everyone to `LOBBY`.
- Set all participants to Not Ready.

### 28.4 Return to Lobby

After `FINISHED`, the administrator sees **Return to Lobby**.

It MUST:

- Close the result state for everyone.
- Clear match-specific board, order, colour, elimination, and animation data.
- Preserve approved participant identities.
- Preserve each participant's current Playing/Spectating preference from the concluded match.
- Set all prospective players to Not Ready.
- Allow role and username editing again.

Previous active players and previous spectators all enter the same ready lobby.

### 28.5 Copy invitation link

The administrator lobby MAY provide a **Copy Invite Link** control. It must expose the link only to the authenticated administrator and must not log the token.

---

## 29. Match outcomes and dialogs

### 29.1 Victory

After the decisive wave presentation, show a clear dialog:

```text
<username> wins!
```

Only the administrator sees the Return to Lobby action. Other users see a waiting message indicating that the administrator will return the room to the lobby.

### 29.2 Administrator abort

No winner is declared. Clients transition directly to the lobby after the server reset.

### 29.3 Technical draw

Show:

```text
Technical draw
This cascade entered a repeating loop.
```

### 29.4 Technical error

Guests see:

```text
The match was halted because of a technical error.
```

The administrator additionally sees the safe error code and diagnostic ID.

---

## 30. Main game interface

### 30.1 Layout

The running-game interface MUST use a landscape, two-column layout:

- Narrower sidebar on the left.
- Main 11 × 6 grid on the right.
- Relaxed outer page margins.
- A clear margin around the outside border of the grid.
- No 3D effect on the wireframe itself.

The board should dominate the available width while the sidebar remains readable.

### 30.2 Sidebar

The sidebar MUST visually stand out from the page background and contain:

1. Current game status.
2. Active-player list in fixed turn order.
3. Spectating sub-list when non-empty.
4. Administrator End Game control in the administrator view.

### 30.3 Current-player indication

The current active player MUST be indicated through all of:

- A small coloured bullet or badge next to the username.
- Bold username text.
- The grid wireframe changing to that player's assigned colour.

During `RESOLVING_CASCADE`, the wireframe retains the acting player's colour until the move is complete.

### 30.4 Eliminated players

An eliminated active player's row remains in its original turn-order position and shows:

- A small red cross.
- Muted presentation.
- No removal from the list.

### 30.5 Disconnected players

A disconnected participant MUST have a distinct connection-status marker that is not confused with elimination.

### 30.6 Spectators

Spectators appear under a `Spectating` heading in neutral grey. They have no board controls.

### 30.7 Guest controls during a match

An active guest's only gameplay interaction is selecting a legal board cell during their turn.

Spectators have no interactive game controls.

The administrator has the same board interaction rules as any active player plus administrative controls.

---

## 31. Join and lobby interface design

### 31.1 Consistent visual system

Join, waiting, lobby, administrator login, and game screens MUST share:

- Deep navy or blue-purple page background.
- Slightly lighter dark panels.
- High-contrast off-white primary text.
- Muted blue-grey secondary text.
- Minimal decoration.
- Simple, clear labels.
- Strong focus states.
- No faux-3D cards or excessive gradients.

Suggested initial design tokens:

```text
Page background:    #090D1B
Panel background:   #12182A
Raised surface:     #19213A
Primary text:       #F4F6FF
Muted text:         #98A2C3
Danger:             #E5484D
Success:            #36C98F
Spectator text:     #8B93A7
```

These tokens may be adjusted for tested contrast and polish.

### 31.2 Guest states

The guest interface MUST clearly distinguish:

- Invalid invitation.
- Host offline.
- Room full.
- Username entry.
- Awaiting administrator approval.
- Admission denied.
- Lobby.
- Spectating ongoing match.
- Active match.
- Duplicate active tab.
- Reconnection.

### 31.3 Minimalism

The join and lobby interfaces should be simple, unambiguous, and fuss-free. Do not introduce decorative features that obscure the primary next action.

---

## 32. Minimum viewport behaviour

Version one targets desktop browsers.

The application SHOULD function at a viewport of approximately 1024 × 640 CSS pixels or larger and SHOULD be optimized for common laptop displays such as 1366 × 768.

Below the supported threshold, replace the normal interface with a clear notice such as:

```text
This version of the game requires a desktop-sized browser window.
```

Do not compress the board into an unusable mobile layout.

---

## 33. Orb rendering

### 33.1 General visual form

Orbs MUST appear as coloured three-dimensional spheres using lightweight browser rendering, preferably CSS radial gradients and transforms.

A full WebGL or external 3D engine is not required for version one.

### 33.2 One orb

A cell containing one stable orb shows one stationary sphere.

There is no continuous rotation or gyration.

### 33.3 Two-orb complex

A stable two-orb cell shows:

- Two coloured 3D spheres.
- Moderate overlap, appearing somewhat merged.
- Rotation around two axes simultaneously.
- Unequal rotation durations.
- A slight phase and/or transform-origin offset on one axis.
- An asymmetrical gyrating result rather than a flat circular orbit.

### 33.4 Three-orb complex

A stable three-orb cell shows:

- Three coloured 3D spheres.
- Moderate overlap, appearing somewhat merged.
- Simultaneous two-axis rotation.
- Unequal durations and an offset axis or phase.
- A moderately faster overall motion than the two-orb complex.

### 33.5 Nested transforms

Two-axis motion SHOULD use nested transform containers so separate animations do not overwrite the same CSS `transform` property.

Conceptually:

```text
outer wrapper: one-axis rotation
  inner wrapper: second-axis rotation with offset
    orb formation
```

The two animation periods SHOULD NOT be a perfectly synchronized ratio.

### 33.6 Mild overlap outside cells

Multi-orb complexes may extend slightly beyond cell boundaries. Adjacent complexes may clip through each other mildly.

Sizes MUST be calibrated so overlap remains mild rather than visually chaotic.

### 33.7 Transient critical state

Stable cells never retain a count at or above critical mass.

During cascade presentation, a cell that has just become unstable MAY briefly display a transient critical pulse or critical cluster before emitting outbound orbs.

An interior cell does not need a persistent four-orb rotating complex. A brief four-direction critical cue is sufficient before its explosion.

---

## 34. Cascade animation contract

### 34.1 Logical separation

Animation is a presentation of server-issued events and MUST NOT drive game logic.

### 34.2 Wave payload

Every animation wave SHOULD contain enough information to render deterministically:

```ts
type CascadeWave = {
  waveIndex: number;
  sources: Array<{
    row: number;
    column: number;
    criticalMass: number;
    ownerPlayerId: string;
    destinations: Array<{ row: number; column: number }>;
  }>;
  resultingBoardSnapshotOrDelta: unknown;
  eliminatedPlayerIds: string[];
  decisiveWinnerPlayerId: string | null;
};
```

Exact serialization may differ, but it MUST be versioned and deterministic.

### 34.3 Visual sequence for a wave

For each wave:

1. Indicate unstable source cells briefly.
2. Decrement or remove the source visual at departure.
3. Emit one travelling sphere toward each orthogonal destination.
4. Move travelling spheres linearly from source-cell centre to destination-cell centre.
5. Render all source explosions in the same wave concurrently.
6. Place travelling orbs above the wireframe in visual stacking order.
7. Update recipient ownership and count when travelling orbs arrive.
8. Reconcile to the authoritative post-wave state.
9. Continue to the next wave after a short settle interval.

### 34.4 Decisive wave

If a wave is decisive:

- Render that wave completely.
- Do not render any later queued wave.
- Stop all rotating and travelling animation as necessary for the result dialog.
- Present the winner.

### 34.5 Cancellation

Animations MUST be cancellable by:

- Administrator End Game.
- A newer room revision.
- Match ID change.
- Server-issued reset.
- Technical failure.

No stale animation may mutate current React state after cancellation.

### 34.6 Tuning

Travel duration, critical pulse duration, and settle duration are implementation constants. They SHOULD feel responsive while allowing the cascade path to be understood.

The implementation SHOULD support reduced-motion preferences by simplifying continuous rotations and shortening transitions without changing game timing or authoritative outcomes.

---

## 35. Real-time protocol

### 35.1 Versioning

All WebSocket messages MUST include a protocol version.

Server state events MUST include the current room revision and, during a match, match ID.

### 35.2 Client action types

At minimum, support logically equivalent actions for:

```text
SET_USERNAME
SET_ROLE
SET_READY
PLACE_ORB
ADMIN_ACCEPT_REQUEST
ADMIN_DENY_REQUEST
ADMIN_REMOVE_PARTICIPANT
ADMIN_START_GAME
ADMIN_END_GAME
ADMIN_RETURN_TO_LOBBY
CLIENT_HEARTBEAT or equivalent liveness mechanism
```

Authentication is established by the WebSocket upgrade request and secure cookies, not by trusting an identity field in the payload.

### 35.3 Server event types

At minimum, support logically equivalent events for:

```text
FULL_SNAPSHOT
HOST_PRESENCE_CHANGED
ADMISSION_REQUESTED
ADMISSION_DECIDED
LOBBY_UPDATED
GAME_STARTED
MOVE_RESOLUTION
TURN_READY
PARTICIPANT_CONNECTION_CHANGED
ADMIN_HOLD_STARTED
ADMIN_HOLD_ENDED
MATCH_FINISHED
ROOM_RESET
ACTION_REJECTED
FATAL_PROTOCOL_ERROR
```

Silent invalid board clicks do not require a visible `ACTION_REJECTED` response, though the server may record or acknowledge them internally.

### 35.4 Idempotency

Every state-changing client action MUST include a unique `clientActionId`.

The server MUST prevent duplicated processing caused by retries or reconnection.

### 35.5 Heartbeats and liveness

The implementation MUST detect stale connections in a reasonable period.

It SHOULD use a hibernation-compatible liveness method and MAY use Durable Object WebSocket auto-response features where appropriate.

The liveness mechanism must not expose or depend on game authority in the client.

### 35.6 Payload validation

Use shared runtime schemas or equivalent validation for all network payloads.

TypeScript compile-time types alone are insufficient for untrusted messages.

---

## 36. Persistence

### 36.1 Durable state

The following MUST be persisted in Durable Object storage when applicable:

- Schema version.
- Approved participant identities.
- Hashed participant-session credentials.
- Usernames.
- Lobby roles.
- Ready state.
- Current room phase.
- Active match state.
- Board state.
- Turn order.
- Colour assignment.
- Current turn.
- First-move completion.
- Elimination state.
- Pending administrator hold and timeout.
- Current resolution metadata required for safe restart.
- Exceptional diagnostics.

### 36.2 Ephemeral state

Raw WebSocket objects and transient connection handles remain runtime state, reconstructed through the WebSocket Hibernation API and persisted participant metadata as required.

### 36.3 Commit ordering

For important state transitions, the server MUST persist authoritative state before acknowledging success or broadcasting a state that could not be reconstructed after runtime restart.

### 36.4 SQLite schema migration

The Durable Object's application-level SQLite schema MUST have an internal version and safe initialization path.

Wrangler's Durable Object class migration and the object's SQL table migration are separate concerns and both must be handled deliberately.

### 36.5 No persistent public history

Version one does not retain a public match history, rankings, or player statistics.

Normal completed match state may be cleared when returning to the lobby. Exceptional diagnostics may be retained as specified.

---

## 37. Logical data model

Exact table and interface design may vary, but the following concepts MUST exist.

### 37.1 Participant

```ts
type Participant = {
  id: string;
  isAdmin: boolean;
  username: string;
  usernameKey: string;
  connected: boolean;
  lobbyRole: "PLAYING" | "SPECTATING";
  ready: boolean;
  approvedAt: number;
};
```

### 37.2 Match participant

```ts
type MatchParticipant = {
  participantId: string;
  usernameAtStart: string;
  colour: string;
  turnOrderIndex: number;
  hasCompletedFirstMove: boolean;
  eliminated: boolean;
};
```

### 37.3 Match state

```ts
type MatchState = {
  matchId: string;
  board: Cell[][];
  players: MatchParticipant[];
  currentTurnOrderIndex: number;
  turnNumber: number;
  substate: "AWAITING_INPUT" | "RESOLVING_CASCADE";
  openingRoundComplete: boolean;
  pendingResolution: unknown | null;
  outcome: unknown | null;
};
```

### 37.4 Room state

```ts
type RoomState = {
  roomRevision: number;
  phase: "LOBBY" | "RUNNING" | "FINISHED";
  participants: Participant[];
  pendingAdmissions: unknown[];
  adminConnected: boolean;
  adminHoldExpiresAt: number | null;
  match: MatchState | null;
};
```

Public snapshots MUST exclude session hashes, secret values, internal rate-limit data, and other sensitive fields.

---

## 38. UI state synchronization

### 38.1 Full snapshot on connection

Every successfully authenticated WebSocket receives a full role-appropriate snapshot before incremental events.

### 38.2 No optimistic board mutation

The client MUST NOT permanently mutate the board immediately on click. It waits for the server-accepted move resolution.

A temporary pressed visual state is acceptable only if it cannot be mistaken for an accepted orb.

### 38.3 Revision handling

A client receiving an event older than its current room revision MUST ignore it.

A revision gap SHOULD trigger a full-snapshot request or reconnect.

### 38.4 Match epoch

Every animation and match event MUST be scoped to match ID. A room reset or new match makes all prior events stale.

---

## 39. Accessibility and usability

Version one is desktop-first but SHOULD provide:

- Semantic buttons and form labels.
- Visible keyboard focus.
- Sufficient text contrast.
- Status text in addition to colour.
- Screen-reader-friendly status announcements for turn changes and match results.
- Board cells that can be focused and activated by keyboard if reasonably achievable without delaying core delivery.
- A reduced-motion mode.

Colour alone MUST NOT communicate current turn, elimination, disconnection, readiness, or success.

---

## 40. Error handling

### 40.1 Recoverable network interruption

The client SHOULD attempt bounded automatic WebSocket reconnection with exponential backoff and jitter.

During reconnect:

- Show a concise reconnecting status.
- Disable input.
- Preserve no unconfirmed optimistic game state.

### 40.2 Session invalidation

If a session is invalid or removed:

- Close the WebSocket.
- Clear the local session indication.
- Return the user to the appropriate join or administrator login page.

### 40.3 Protocol mismatch

An unsupported protocol version MUST produce a clear reload/update message rather than undefined behaviour.

### 40.4 Persisted-state corruption

If persisted room state fails validation:

- Do not guess or partially continue.
- Record a diagnostic.
- Prevent moves.
- Show a safe technical-unavailable state.
- Provide the administrator with an error code.

Destructive recovery tooling is out of scope unless explicitly requested.

### 40.5 Logging

Use structured logs with safe fields such as:

- Event name.
- Room revision.
- Match ID.
- Move ID.
- Participant ID.
- Outcome code.
- Duration.
- Counts.

Never log credentials or raw secrets.

---

## 41. Repository and code boundaries

The existing project directory must be used in place. Do not create a nested `chain-reaction-omp` directory.

The codebase MUST maintain clear logical boundaries equivalent to:

```text
src/
  client/
    admin/
    join/
    lobby/
    game/
    animations/
    components/
    styles/

  engine/
    board.ts
    rules.ts
    cascade.ts
    victory.ts
    hashing.ts

  server/
    worker.ts
    game-room.ts
    auth.ts
    sessions.ts
    protocol.ts
    persistence.ts
    validation.ts

  shared/
    types.ts
    messages.ts
    schemas.ts
    constants.ts

tests/
  engine/
  server/
  integration/
  e2e/
```

Exact filenames may follow the generated Cloudflare template, but these responsibilities MUST remain separated.

### 41.1 Engine isolation

No module under the pure engine boundary may import React, Worker environment bindings, Durable Object classes, or browser APIs.

### 41.2 Shared schemas

Network message schemas and public snapshot types SHOULD be shared between client and server without exposing server-only secrets or persistence types.

### 41.3 Component scope

Do not implement the application as one large React component or one large Durable Object method. Keep state transitions and rendering responsibilities testable.

### 41.4 Quality tooling

The repository MUST provide scripts for:

```text
dev
build
test
test:watch or equivalent
typecheck
lint
format or format:check
deploy
```

Deployment scripts MUST not run as part of ordinary tests or builds.

---

## 42. Testing requirements

### 42.1 Engine unit tests

At minimum, test:

1. Neighbour counts for every board coordinate.
2. Correct critical mass and stable capacity.
3. Legal placement in vacant cells.
4. Legal placement in own cells.
5. Rejection of opponent-owned cells.
6. Corner explosion.
7. Edge explosion.
8. Interior explosion.
9. Ownership conversion.
10. Multiple same-wave contributions to one destination.
11. A source remaining unstable for a later wave.
12. Canonical deterministic ordering.
13. Orb-count invariant.
14. Opening-round protection.
15. Elimination immediately after opening-round completion.
16. Eliminated-player turn skipping.
17. Decisive victory detection after a full wave.
18. Truncation of later monochromatic waves.
19. Cycle-detection handling using constructed state fixtures.
20. Hard safety ceilings.
21. No-owner impossible-state error.
22. Fixed 11 × 6 maximum stable total of 164.

### 42.2 Room state-machine tests

Test all permitted and rejected transitions, including:

- Start Game prerequisites.
- Wrong-role actions.
- Guest attempts at administrator commands.
- Input during cascade.
- Stale match ID.
- Stale turn number.
- Duplicate action ID.
- End Game during cascade.
- Return to Lobby from each outcome.
- Administrator hold and three-minute expiry.

### 42.3 Authentication and session tests

Test:

- Correct administrator login.
- Incorrect login and rate limiting.
- Secure cookie attributes.
- Invalid invitation token.
- Valid invitation exchange.
- Approved guest session restoration.
- Removed-session rejection.
- Duplicate active tab.
- Username normalization and uniqueness.

### 42.4 Integration tests

Use the Cloudflare-compatible local runtime to test:

- Worker-to-Durable-Object routing.
- WebSocket upgrade.
- WebSocket hibernation-compatible handlers.
- Persistence across object reconstruction.
- Full snapshot on reconnect.
- Multiple browser clients receiving the same revision sequence.

### 42.5 End-to-end tests

Use isolated browser contexts to test at least:

- Administrator login.
- Two guest admission flows.
- Lobby readiness.
- Start Game.
- Valid moves and turn changes.
- Silent invalid click.
- Spectator joining during a running match.
- Guest reconnect.
- Administrator disconnect and reconnect.
- Administrator timeout abort.
- Victory dialog.
- Return to Lobby.

### 42.6 Test determinism

Random order and colour assignment must be injectable or seedable in tests while remaining cryptographically random in production.

---

## 43. Acceptance scenarios

Version one is not complete until the following are demonstrated.

### Scenario A — Host offline

- Valid guest link opens.
- Host-offline message appears.
- Username submission is unavailable.
- No guest enters the operational lobby.

### Scenario B — Admission

- Administrator connects through `/admin`.
- Guest submits a valid unique username.
- Administrator sees the request.
- Deny prevents entry.
- A later accepted request establishes a persistent guest session.

### Scenario C — Lobby prerequisites

- Checklist begins with red crosses.
- Administrator and at least one guest select Playing.
- Names are unique.
- All players become Ready.
- Every prerequisite turns green.
- Start Game becomes enabled only then.

### Scenario D — Random initialization

- Starting order is random and not administrator-editable.
- Player colours are unique and random.
- Administrator is treated like any other player for colour and order.
- Board is empty and exactly 11 × 6.

### Scenario E — Invalid click

- Current player clicks an opponent-owned cell.
- Nothing visible happens.
- Server state and turn remain unchanged.

### Scenario F — Cascade

- An unstable cell emits the correct number of travelling orbs.
- Recipients increment and change ownership.
- Multiple waves render in order.
- No player can place during resolution.

### Scenario G — Elimination protection

- No one is eliminated before all starting players make a first legal move.
- After protection ends, zero-orb players are eliminated and skipped.

### Scenario H — Victory truncation

- A decisive wave removes the last opposing colour.
- That wave finishes rendering.
- Later queued same-colour waves are not rendered.
- Winner dialog names the correct username.

### Scenario I — Late admission

- A guest requests admission during a running match while room capacity remains.
- Administrator accepts.
- Guest joins as a spectator.
- Spectator appears in neutral grey and cannot interact.
- After Return to Lobby, the participant may select Playing.

### Scenario J — Guest reconnection

- Guest closes the tab and reopens the link in the same browser before their turn.
- Their existing identity and current game state are restored.
- If it is their turn, play can continue.

### Scenario K — Disconnected current player

- Current player disconnects.
- Status waits for that username.
- No one else can move.
- Reconnection restores the turn.
- Administrator can alternatively abort.

### Scenario L — Administrator disconnect

- Administrator disconnects during a match.
- All new input is held.
- Administrator reconnecting within three minutes resumes the same match.
- Failing to reconnect causes automatic abort and lobby return.

### Scenario M — Administrator elimination

- Administrator is eliminated normally.
- They remain connected as an observer.
- End Game remains available.
- Match continues for the other players.

### Scenario N — Room capacity

- Eight approved participants including administrator fill the room.
- A ninth request cannot be accepted.
- Removing a lobby guest frees one position.

### Scenario O — Duplicate tab

- The same guest session is open in a second active tab.
- The second tab cannot control the participant.
- It displays the duplicate-session message.

### Scenario P — Abort during animation

- Administrator confirms End Game during a cascade.
- All clients cancel pending animation.
- No stale wave updates the new lobby.
- Everyone returns Not Ready.

---

## 44. Performance expectations

For the maximum eight connected participants:

- Ordinary move acknowledgement should feel immediate on normal broadband.
- The server must serialize actions without race conditions.
- React rendering should remain smooth on an ordinary desktop browser.
- Continuous orb animations should not cause unbounded CPU growth.
- Event listeners, timers, and animation handles must be cleaned up on state change.
- State snapshots should remain compact; a 66-cell board does not justify complex compression.
- No client should receive secrets or server-only participant-session data.

The product is optimized for a small private friend group, not internet-scale public matchmaking.

---

## 45. Deployment and operations requirements

### 45.1 Existing setup

The project owner's computer is already authenticated to Cloudflare through Wrangler OAuth.

Implementation MUST NOT overwrite or expose Wrangler's global credential files.

### 45.2 No unapproved deployment

Codex or another agent MUST NOT:

- Run production deployment.
- Create production secrets.
- Rotate production secrets.
- Delete Cloudflare resources.
- Change billing plan.

without an explicit instruction from the project owner.

### 45.3 First deployment

Before first production deployment:

- All required checks must pass.
- Production secrets must be configured manually by the project owner through Wrangler prompts.
- `wrangler.jsonc` must contain the Durable Object binding and initial `new_sqlite_classes` migration.
- The Worker must serve frontend assets and API routes.
- The WebSocket upgrade path must route to the named primary Durable Object.

### 45.4 Normal operation

Once deployed, the website remains available. Starting and ending matches happens only through the application UI.

### 45.5 Deployment during matches

The project owner SHOULD avoid deploying a new version while a match is running. Reconnection and persistence must be robust, but a deliberate mid-match deployment is unnecessary risk.

---

## 46. Implementation milestones

The intended implementation order is:

```text
Milestone 0 — Repository and Cloudflare bootstrap
Milestone 1 — Pure deterministic game engine
Milestone 2 — Durable room state machine and persistence
Milestone 3 — Authentication, invitation, admission, and reconnection
Milestone 4 — Join and ready-lobby interfaces
Milestone 5 — WebSocket synchronization and presence
Milestone 6 — Main board and sidebar interface
Milestone 7 — Cascade and orb animation system
Milestone 8 — Administrator controls and exceptional outcomes
Milestone 9 — End-to-end testing, hardening, and deployment preparation
```

Each milestone MUST finish with passing tests relevant to that layer before later milestones begin.

The pure game engine must be substantially complete before animation work begins.

---

## 47. Deferred version-two candidates

The following are explicitly deferred and must not leak into version-one scope:

- 16 × 9 board option.
- Administrator board-size toggle.
- More than eight total participants.
- Multiple private rooms.
- Reconnect codes for cross-browser or cross-device recovery.
- Host transfer or backup administrator.
- Configurable colour palettes.
- Turn timer.
- Match history and statistics.
- Sound design.
- Mobile layout.
- Installable Progressive Web App.
- Public deployment discovery.

---

## 48. Official implementation references

Implementation agents SHOULD verify current APIs against official Cloudflare documentation at build time, especially because platform configuration may evolve.

Primary references:

- Cloudflare React + Vite Workers guide: `https://developers.cloudflare.com/workers/framework-guides/web-apps/react/`
- Cloudflare Workers static assets: `https://developers.cloudflare.com/workers/static-assets/`
- Cloudflare Durable Objects overview: `https://developers.cloudflare.com/durable-objects/`
- Durable Objects WebSockets and hibernation: `https://developers.cloudflare.com/durable-objects/best-practices/websockets/`
- WebSocket hibernation server example: `https://developers.cloudflare.com/durable-objects/examples/websocket-hibernation-server/`
- Durable Object migrations: `https://developers.cloudflare.com/durable-objects/reference/durable-objects-migrations/`
- SQLite-backed Durable Object storage: `https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/`
- Worker secrets: `https://developers.cloudflare.com/workers/configuration/secrets/`
- Worker environment variables and local secrets: `https://developers.cloudflare.com/workers/configuration/environment-variables/`
- Wrangler: `https://developers.cloudflare.com/workers/wrangler/`

Official current documentation takes precedence over obsolete examples for Cloudflare-specific syntax, but it must not be used to silently alter the product behaviour defined in this specification.

---

## 49. Definition of done for version one

Version one is done only when:

1. All mandatory requirements in this document are implemented.
2. The engine tests and state-machine tests pass.
3. The principal end-to-end acceptance scenarios pass.
4. No real secret is committed to the repository.
5. The application runs locally through the Cloudflare-compatible development runtime.
6. The production build succeeds.
7. The project owner has reviewed the final pre-deployment summary.
8. The project owner explicitly authorizes production secret creation and deployment.
9. The deployed `workers.dev` application supports a complete private multiplayer session among real browser clients.
10. The project owner can administer admissions, start a match, play, abort, receive a result, and return everyone to the lobby without using the Cloudflare dashboard or terminal.

---

**End of authoritative specification.**
