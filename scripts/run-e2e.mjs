/* global process */

import { spawn } from "node:child_process";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { resolve } from "node:path";

import { TEST_ONLY_SECRETS } from "../tests/e2e/test-secrets.mjs";

const runtimeParent = resolve(".e2e-runtime");
await mkdir(runtimeParent, { recursive: true });
const runtimePath = await mkdtemp(resolve(runtimeParent, "run-"));

function run(modulePath, args, environment) {
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn(process.execPath, [resolve(modulePath), ...args], {
      cwd: process.cwd(),
      env: environment,
      stdio: "inherit",
      windowsHide: true,
    });
    child.once("error", rejectRun);
    child.once("exit", (code, signal) => {
      if (code === 0) {
        resolveRun();
        return;
      }
      rejectRun(
        new Error(
          signal === null
            ? `Command exited with code ${String(code)}.`
            : `Command ended with signal ${signal}.`,
        ),
      );
    });
  });
}

const testEnvironment = {
  ...process.env,
  CHAIN_REACTION_E2E: "1",
  CHAIN_REACTION_E2E_PERSIST_PATH: runtimePath,
  ADMIN_PASSWORD_HASH: TEST_ONLY_SECRETS.administratorPasswordHash,
  SESSION_SIGNING_KEY: TEST_ONLY_SECRETS.sessionSigningKey,
  INVITE_TOKEN: TEST_ONLY_SECRETS.invitationToken,
};

const args = process.argv.slice(2);
if (args.includes("matrix.spec.ts"))
  testEnvironment.CHAIN_REACTION_MATRIX = "1";
try {
  await run("node_modules/vite/bin/vite.js", ["build"], process.env);
  await run(
    "node_modules/@playwright/test/cli.js",
    ["test", ...process.argv.slice(2)],
    testEnvironment,
  );
} finally {
  await rm(runtimePath, {
    recursive: true,
    force: true,
    maxRetries: 10,
    retryDelay: 250,
  });
}
