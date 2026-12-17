import { TEST_ONLY_SECRETS } from "./test-secrets.mjs";
import { execFileSync } from "node:child_process";
import { test, expect } from "@playwright/test";
import { assertAccessible, expectNoHorizontalOverflow } from "./helpers";

test("solo responds, survives refresh and restarts on a small screen", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  execFileSync(process.execPath, [
    "scripts/check-site.mjs",
    "http://localhost:4173",
  ]);
  await page.goto("/");
  await page.getByText("Single player", { exact: true }).click();
  const cells = page.locator("[data-game-cell]");
  await cells.first().click();
  await expect(page.getByText("Your turn", { exact: true })).toBeVisible();
  await expect(page.locator(".game-cell--occupied")).toHaveCount(2);
  await page.reload();
  await expect(page.locator(".game-cell--occupied")).toHaveCount(2);
  await expectNoHorizontalOverflow(page);
  await page.getByText("Restart", { exact: true }).click();
  await expect(page.locator(".game-cell--occupied")).toHaveCount(0);
  await page.getByText("Home", { exact: true }).click();
  await expect(page.getByText("Multiplayer")).toBeVisible();
});

async function pair(
  a: import("@playwright/test").Page,
  b: import("@playwright/test").Page,
) {
  for (const [i, page] of [a, b].entries()) {
    await page.goto("/#rooms");
    await page.getByLabel("Public nickname").fill(i ? "Ben" : "Alice");
    await page.getByText("Enter lobby").click();
    await page.getByText("Ready up", { exact: true }).click();
  }
  await a.getByText("Challenge", { exact: true }).click();
  await b.getByText("Accept", { exact: true }).click();
  await expect(a.locator("[data-game-cell]")).toHaveCount(66);
  return (await a.locator("[data-game-cell]").first().isEnabled())
    ? ([a, b] as const)
    : ([b, a] as const);
}
test("challenge, spectate, resume and forfeit", async ({ browser }, info) => {
  const a = await (await browser.newContext()).newPage(),
    b = await (await browser.newContext()).newPage(),
    c = await browser.newPage();
  const [first, second] = await pair(a, b);
  await first.locator("[data-game-cell]").first().click();
  await expect(second.getByText("Your turn")).toBeVisible();
  await second.reload();
  await expect(second.locator(".game-cell--occupied")).toHaveCount(1);
  await c.goto("/#rooms");
  await c.getByText("Enter lobby").click();
  await c.getByText("Spectate").click();
  await expect(c.locator(".game-cell--occupied")).toHaveCount(1);
  await expect(c.locator("[data-game-cell]:enabled")).toHaveCount(0);
  await second.locator("[data-game-cell]").last().click();
  await first.locator("[data-game-cell]").first().click();
  await expect(c.locator(".game-cell--occupied")).toHaveCount(3);
  await assertAccessible(second, info, "match");
  first.once("dialog", (dialog) => {
    void dialog.accept();
  });
  await first.getByText("Forfeit", { exact: true }).click();
  await expect(second.getByText(/ wins$/)).toBeVisible();
  await second.getByText("Return to lobby").click();
  for (const page of [a, b, c]) {
    await page.getByText("Leave lobby").click();
    await expect(page.getByText("Enter lobby")).toBeVisible();
    await page.close();
  }
});
test("real disconnect grace", async ({ browser }) => {
  test.setTimeout(130000);
  const [first, second] = await pair(
    await browser.newPage(),
    await browser.newPage(),
  );
  const started = Date.now();
  await first.close();
  await expect(second.getByText(/^Offline /)).toBeVisible();
  await expect(second.getByText(/ wins$/)).toBeVisible({ timeout: 105000 });
  expect(Date.now() - started).toBeGreaterThanOrEqual(89000);
  await second.close();
});

test("admin console reads live multiplayer activity without becoming a private host", async ({
  page,
  browser,
}, info) => {
  const sockets: string[] = [];
  page.on("websocket", (ws) => sockets.push(ws.url()));
  await page.goto("/");
  await expect(page.locator(".start-game .button").first()).toHaveText(
    "Multiplayer",
  );
  await page.getByRole("link", { name: "Administrator entry" }).click();
  await page
    .getByLabel("Administrator passphrase")
    .fill(TEST_ONLY_SECRETS.administratorPassphrase);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByText("Live matches")).toBeVisible();
  await expect(
    page.getByText(/Pending admission|Start Game|private room|Welcome,/i),
  ).toHaveCount(0);
  await assertAccessible(page, info, "console");
  await page.setViewportSize({ width: 360, height: 800 });
  await expectNoHorizontalOverflow(page);
  const guest = await browser.newPage();
  try {
    await guest.goto("/#rooms");
    await guest.getByText("Enter lobby").click();
    await guest.getByText("Ready up", { exact: true }).click();
    await expect(
      page
        .locator(".activity-grid div")
        .filter({ hasText: "Ready to play" })
        .locator("dd"),
    ).toHaveText("1", { timeout: 22000 });
    await guest.getByText("Leave lobby").click();
  } finally {
    await guest.close();
  }
  await page.reload();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByLabel("Administrator passphrase")).toBeVisible();
  expect(sockets.filter((s) => s.includes("/api/ws"))).toHaveLength(0);
});
