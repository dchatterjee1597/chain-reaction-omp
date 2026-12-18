# Chain Reaction OMP

[Play online](https://chain-reaction-omp.dcprojects.workers.dev/) · [Game rules](docs/PLAY.md) · [Project guide](docs/README.md) · [Contributing](CONTRIBUTING.md)

Chain Reaction is a turn-based strategy game. Place orbs on the board to trigger bursts, capture neighbouring cells and eliminate your opponent’s colour. A corner needs just two orbs to burst. A single move there can set off a cascade across the board.

- **[Single player](https://chain-reaction-omp.dcprojects.workers.dev/#solo)** lets you play against Ion. You move first. The game runs in your browser.
- **[Multiplayer](https://chain-reaction-omp.dcprojects.workers.dev/#rooms)** lets you challenge another player or watch a live match. Join with a temporary nickname. No account or invitation is required.
- **Private games** have a separate host console at `/private-host`. The host invites and admits players.

## Run locally

Use Node.js 24.13 or later in the 24.x series.

```sh
npm ci
npm run dev
```

Open the localhost URL printed by Vite. Solo and public multiplayer work without credentials. To try a match on one computer, open the lobby in two separate browser profiles and choose **Ready up** in each.

## Inside the repository

The React client and Cloudflare Worker share a TypeScript [game engine](src/engine/README.md). The Worker validates multiplayer moves and stores matches in Durable Objects.

- [Project guide](docs/README.md) maps game features to source files.
- [Contributing](CONTRIBUTING.md) covers tests and pull requests.
- [Hosting](docs/DEPLOYMENT.md) covers secrets and deployment. [Operations](docs/OPERATIONS.md) covers limits, monitoring and recovery.

[MIT license](LICENSE) · [Third-party notices](public/notices.txt) · [Privacy](public/privacy.html)
