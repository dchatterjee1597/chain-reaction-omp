# Ready lobby operations

## Local verification

Run `npm ci`, `npm run install:e2e-browser` and `npm run check:staging`. This runs the release suite against disposable local storage and performs a bundle dry run. It never uploads secrets or code. Server tests exercise private SQLite migrations, invalid state, eviction and alarms. The public capacity test simulates 64 seats and 240 moves in 12 simultaneous games. This tests application logic only.

## Before hosted verification

Use a separately named staging Worker with independent Durable Object namespaces, synthetic users and staging-only secrets. Check the account, Worker name, migration tags and bindings before any approved release. Never point staging at production data. The original private GameRoom remains on v1. The additive v2 migration creates PublicLobby. Its new lobby-v2 storage entry deliberately starts empty and leaves the experimental rooms-v1 entry untouched. Drain prototype matches first. A rollback to the old prototype cannot resume challenge games.

Record the prior Worker version, binding names and a recovery point for each namespace. On staging, exercise a private game and reconnect across the upgrade. Verify the private roster and board, create two simultaneous public matches, switch spectator views, test reconnection and wait for a forfeit. Rehearse restoring a compatible build retaining both class exports and bindings. Verify private data again and rerun the health check. Never reverse a storage migration by deleting a class. Test restoring data to an isolated namespace before using a recovery point.

## Credential rotation

Use a new independent administrator credential, signing key and invitation token for each host. Generate them privately with the existing generator only during authorized setup. Keep the passphrase in a password manager. Supply only ADMIN_PASSWORD_HASH, SESSION_SIGNING_KEY and INVITE_TOKEN through the host secret manager. Never use a shared terminal transcript or build logs for credentials. Plan a maintenance window and drain sockets first. Rotate all three together. Changing the password or invite token alone does not revoke issued sessions. Verify the previous login, invitation and cookie fail and the replacement login and fragment invitation succeed. Path invitations always redirect to unavailable. Avoid request body logging, URL logging of legacy links and publishing diagnostic exports.

## Monitoring and support

Use `npm run check:site -- https://your-host.example` against an authorized origin. The probe verifies health, shell framing protection, privacy page and anonymous denial of admin access. It reads no player records. Set the GitHub Actions repository variable GAME_ORIGIN to the HTTPS origin to enable hourly checks. Subscribe the operator to workflow failure notifications and test delivery on staging. Remove the variable to disable probes. The workflow does not deploy.

Open /admin for aggregate multiplayer activity. The private host page at /private-host uses the same credential and has its own connection. Use the hosting dashboard for exceptions, compute time, Durable Object requests and storage. Investigate unhandled_api_error and room_initialization_unavailable immediately. public_capacity_reached and public_match_started contain no player identifiers. Watch public_snapshot_budget warnings at 5,000, 8,000 and 10,000 changed lobby snapshots per UTC day. At 10,000 the lobby pauses new challenges and acceptances until midnight UTC. Existing games continue. This local counter excludes private rooms, alarm writes and other provider usage. Compare against actual Cloudflare usage. Account-wide billing notifications are intentionally omitted. The application allows 500 public starts per UTC day by default, with 12 concurrent matches and 64 seats. These limits do not cap the provider bill. Solo remains available.

Before opening access, publish a private support address on the hosted privacy page. Collect approximate time, browser and a description only. Never request session cookies or invitations. On failure, check service status and recent changes, preserve redacted diagnostics and roll back only to a rehearsed compatible version.
