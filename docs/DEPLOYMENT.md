# Hosting Chain Reaction

The [Worker configuration](../wrangler.jsonc) serves the built client and API from one origin. It binds `GAME_ROOM` to the private game and `PUBLIC_LOBBY` to the shared lobby. Keep both migration tags when updating an existing installation.

## Local administrator and private games

1. Run `npm run generate:secrets` in a private terminal. Save `ADMIN_PASSPHRASE` in a password manager. Never upload the passphrase.
2. Copy [.dev.vars.example](../.dev.vars.example) to `.dev.vars` and fill in only `ADMIN_PASSWORD_HASH`, `SESSION_SIGNING_KEY` and `INVITE_TOKEN`.
3. Start `npm run dev`. Sign in at `/private-host`. In another browser profile, open `/join#invite=<INVITE_TOKEN>` with the local token and request admission. Keep invitation links private.

## Deploy to Cloudflare

Choose a unique Worker name and confirm the target account with `npx wrangler whoami`. Use separate secrets and Durable Object namespaces for each environment. Update the [privacy notice](../public/privacy.html) with the operator’s contact details and data practices.

Install dependencies and browsers as described in [Contributing](../CONTRIBUTING.md). Run `npm run check:release` to test and inspect a local bundle. GitHub Actions runs checks only.

For a first deployment, generate fresh credentials and put the three Worker values above in the ignored `.production-secrets.json` as a flat JSON object. Keep a secure copy outside the repository. The following commands build the game and publish it with the secrets and database migrations.

```sh
npm run build
npx wrangler deploy --secrets-file .production-secrets.json --strict
```

Remove the temporary secrets file after use. For code updates with existing secrets, use `npm run deploy`. Before updating a live game, record the current version and review [recovery steps](OPERATIONS.md).

Run `npm run check:site -- https://your-host.example` with the deployed origin. Then try a challenge, a spectator connection and a reconnect using separate browser profiles.
