# Deterministic game engine

`src/engine/index.ts` is the public boundary for the pure Chain Reaction rules.
It exports `createInitialGameState`, `resolveMove`, board geometry helpers,
canonical serialization/hashing, constants, and public data types.

```ts
const state = createInitialGameState(["player-a", "player-b"]);
const resolution = resolveMove(state, "player-a", 0, 0);
```

`resolveMove` never mutates its input. An accepted move derives a new state;
a rejected move returns the original state reference with a typed `REJECTED`
outcome. Cascade waves are zero-indexed, fully applied board snapshots in their
canonical execution order. The default resolver always uses the contract's
10,000-source and 2,000-wave safety ceilings.

The modules in this directory intentionally have no frontend, platform,
storage, clock, or randomness dependencies. `tsconfig.engine.json` enforces an
ES-only ambient type environment for this boundary.
