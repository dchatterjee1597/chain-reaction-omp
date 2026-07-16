import { cloudflareTest } from "@cloudflare/vitest-pool-workers";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.jsonc" },
    }),
  ],
  test: {
    include: ["tests/engine/**/*.test.ts", "tests/server/**/*.test.ts"],
    coverage: {
      reporter: ["text", "html"],
    },
  },
});
