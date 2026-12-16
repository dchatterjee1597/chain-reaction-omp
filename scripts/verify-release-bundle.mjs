/* global process */

import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises";
import { basename, join, resolve } from "node:path";

import { TEST_ONLY_SECRETS } from "../tests/e2e/test-secrets.mjs";

const parent = resolve(".release-bundle");
await mkdir(parent, { recursive: true });
const outputPath = await mkdtemp(join(parent, "run-"));

function runDryBundle() {
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn(
      process.execPath,
      [
        resolve("node_modules/wrangler/bin/wrangler.js"),
        "deploy",
        "--dry-run",
        "--outdir",
        outputPath,
      ],
      {
        cwd: process.cwd(),
        env: process.env,
        stdio: "inherit",
        windowsHide: true,
      },
    );
    child.once("error", rejectRun);
    child.once("exit", (code, signal) => {
      if (code === 0) {
        resolveRun();
      } else {
        rejectRun(
          new Error(
            signal === null
              ? `Wrangler dry run exited with code ${String(code)}.`
              : `Wrangler dry run ended with signal ${signal}.`,
          ),
        );
      }
    });
  });
}

async function filesUnder(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await filesUnder(path)));
    } else if (entry.isFile()) {
      files.push(path);
    }
  }
  return files;
}

const forbiddenValues = Object.values(TEST_ONLY_SECRETS);

try {
  await runDryBundle();
  const dryRun = await filesUnder(outputPath);
  if (dryRun.length === 0) {
    throw new Error("Wrangler dry run produced no inspectable bundle files.");
  }
  const files = [...dryRun, ...(await filesUnder(resolve("dist")))];
  let totalBytes = 0;
  for (const file of files) {
    const details = await stat(file);
    totalBytes += details.size;
    const text = (await readFile(file)).toString("utf8");
    if (forbiddenValues.some((value) => text.includes(value))) {
      throw new Error(
        `Test-only credential material entered ${basename(file)}.`,
      );
    }
    if (/^\.(?:dev\.vars|env)(?:\.|$)/u.test(basename(file))) {
      throw new Error(
        "A local secret file entered the build or dry-run bundle.",
      );
    }
  }
  process.stdout.write(
    `Inspected ${String(files.length)} build and dry-run files (${String(totalBytes)} bytes). No test-only credential material found.\n`,
  );
} finally {
  await rm(outputPath, { recursive: true, force: true });
}
