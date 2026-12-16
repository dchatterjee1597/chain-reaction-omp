# Contributing to Chain Reaction OMP

Use Node.js 24.13 or later in the 24.x series. From the repository root, run

```sh
npm ci
npm run install:e2e-browser
npm run dev
```

Open the local address Vite prints. Public rooms and solo require no credentials. Use separate browser profiles for different players. For Linux machines missing browser libraries, use `npx playwright install --with-deps chromium firefox webkit`.

## Making changes

- Start a branch for one change. Describe what players experience, how to reproduce the issue and what changed. Include the browser, viewport and input method for UI bugs.
- Keep move resolution deterministic in `src/engine`. Public room rules live in `src/server/public-domain.ts`. The private room has separate rules in `src/server/room`. Keep protocol types and tests aligned.
- Use fictional players and disposable local state. Never attach real cookies, invitation links, production exports, credentials or unredacted browser traces. For sensitive issues, use the repository's private security reporting option if enabled or contact the maintainer privately.
- Add regression coverage. Run `npm test` for engine, Worker and client tests. Run `npm run test:matrix` for browser coverage. Run browser suites serially because they share the local preview port.
- Before submitting, run `npm audit --audit-level=high` and `npm run check:release`. The latter includes the build, browser tests with real timers and a local Wrangler dry run. No deployment or account credentials are needed.
- Commit dependency changes with the npm lockfile. Regenerate Worker types with `npm run cf-typegen` when bindings or Wrangler change. Check bundled licenses in [the notices](public/notices.txt) when dependencies change.

## Pull requests

Summarize the change, tests run and any remaining limitations. Include screenshots for visible changes using fictional data. Flag changes to persisted data, cookies or public information. CI runs on pushes and pull requests with read-only repository permissions. Contributions should be your own work or material you can distribute under the [MIT license](LICENSE). Preserve applicable notices.

## Hosting a fork

Review [the privacy notice](public/privacy.html) and supply the operator's identity, private contact channel and actual logging and backup practices before launch. Keep the license and bundled notices with distributions. Treat the historical private deployment notes as background.
