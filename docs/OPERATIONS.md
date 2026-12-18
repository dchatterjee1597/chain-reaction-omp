# Operating the game

## Check site health

Run `npm run check:site -- https://your-host.example`. Supply the HTTPS origin without a path, query or fragment. The [probe](../scripts/check-site.mjs) checks the health endpoint, the home page and its framing policy, the privacy page and denial of anonymous access to the admin API.

Set the GitHub Actions repository variable `GAME_ORIGIN` to the same origin to enable [hourly and manual checks](../.github/workflows/health.yml). Remove the variable to disable them. For a failed run, check the configured origin and the first failing request in the job log.

## Monitor public play

Open `/admin` for aggregate activity. Use Cloudflare’s dashboard for exceptions, CPU time, requests and storage. Investigate `unhandled_api_error` and `room_initialization_unavailable` in Worker logs.

| Public lobby limit                                           | Default |
| ------------------------------------------------------------ | ------: |
| Seats, including spectators and reservations                 |      64 |
| Simultaneous matches                                         |      12 |
| Match starts per UTC day                                     |     500 |
| Changed lobby snapshots per UTC day before new matches pause |  10,000 |

Watch for `public_snapshot_budget` at 5,000, 8,000 and 10,000 snapshots. At the last threshold, new challenges and acceptances pause until midnight UTC. Existing games continue. Solo play remains available. The counter excludes private games and alarm writes, so use provider metrics to track costs.

## Updates and recovery

Record the deployed version, bindings and storage recovery points before changes. Rehearse upgrades and restores in an isolated environment. Check that a private roster and board survive reconnects and that public matches progress independently. For rollback, use a version compatible with both stored schemas and class bindings. Deleting a class can destroy its data.

For credential rotation, drain active connections and replace all three [Worker secrets](DEPLOYMENT.md) together. Changing the password or invitation alone leaves issued sessions valid. Verify that old credentials and cookies fail and new ones work. Keep tokens, cookies and unredacted diagnostics out of support reports.
