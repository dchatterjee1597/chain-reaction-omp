import { defineConfig } from "@playwright/test";

const matrix = process.env.CHAIN_REACTION_MATRIX === "1";
const baseURL = matrix ? "https://127.0.0.1:4173" : "http://localhost:4173";

export default defineConfig({
  projects: !matrix
    ? [{ name: "chromium", testIgnore: /matrix\.spec\.ts$/ }]
    : [
        ...(["chromium", "firefox", "webkit"] as const).map((browserName) => ({
          name: browserName + "-desktop",
          testMatch: /matrix\.spec\.ts$/,
          use: { browserName },
        })),
        ...(["chromium", "webkit"] as const).map((browserName) => ({
          name: browserName + "-phone",
          testMatch: /matrix\.spec\.ts$/,
          use: {
            browserName,
            isMobile: true,
            hasTouch: true,
            deviceScaleFactor: 2,
            viewport: { width: 360, height: 800 },
          },
        })),
      ],
  testDir: "./tests/e2e",
  outputDir: "./test-results",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [["line"], ["html", { open: "never" }]],
  use: {
    baseURL,
    ignoreHTTPSErrors: matrix,
    browserName: "chromium",
    viewport: { width: 1_366, height: 768 },
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
    video: "retain-on-failure",
  },
  webServer: {
    ignoreHTTPSErrors: matrix,
    command: matrix
      ? `node node_modules/wrangler/bin/wrangler.js dev --local --local-protocol https --ip 127.0.0.1 --port 4173 --persist-to "${process.env.CHAIN_REACTION_E2E_PERSIST_PATH ?? ".e2e-runtime"}"`
      : "npm run preview -- --host localhost --port 4173 --strictPort",
    url: `${baseURL}/api/health`,
    timeout: 120_000,
    reuseExistingServer: false,
    stdout: "pipe",
    stderr: "pipe",
  },
});
