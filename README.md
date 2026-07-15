# Chain Reaction OMP

Private, desktop-browser Chain Reaction multiplayer application for Cloudflare Workers. `SPEC.md` is the authoritative product contract; `TASKS.md` tracks implementation progress.

## Milestone 0 commands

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
