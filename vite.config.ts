import { cloudflare } from "@cloudflare/vite-plugin";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const e2ePersistencePath = process.env.CHAIN_REACTION_E2E_PERSIST_PATH;

export default defineConfig({
  plugins: [
    react(),
    cloudflare(
      e2ePersistencePath === undefined
        ? {}
        : { persistState: { path: e2ePersistencePath } },
    ),
  ],
});
