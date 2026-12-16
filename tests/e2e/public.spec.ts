import { test, expect } from "@playwright/test";
import { assertAccessible, expectNoHorizontalOverflow } from "./helpers";

test("solo responds, survives refresh and restarts on a small screen", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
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
  await expect(page.getByText("Public rooms")).toBeVisible();
});

test("public room starts without admin, resumes, allows watching, and survives creator leaving", async ({
  browser,
}, testInfo) => {
  const a = await browser.newPage(),
    b = await (await browser.newContext()).newPage(),
    c = await browser.newPage();
  try {
    await a.goto("/#rooms");
    await a.getByLabel("Public nickname").fill("Alice");
    await a.getByText("Create room", { exact: true }).click();
    await expect(a.getByText("Ready up to play")).toBeVisible();
    await b.goto("/#rooms");
    await b.getByLabel("Public nickname").fill("Ben");
    await b.getByText("Join", { exact: true }).click();
    await a.getByText("Ready up", { exact: true }).click();
    await b.getByText("Ready up", { exact: true }).click();
    await a.locator("[data-game-cell]").first().click();
    await expect(b.getByText("Your turn", { exact: true })).toBeVisible();
    await b.reload();
    await expect(b.getByText("Your turn", { exact: true })).toBeVisible();
    await expect(b.locator(".game-cell--occupied")).toHaveCount(1);
    await b.locator("[data-game-cell]").last().click();
    await c.goto("/#rooms");
    await c.getByText("Spectate", { exact: true }).click();
    await expect(c.locator(".game-cell--occupied")).toHaveCount(2);
    await expect(c.locator("[data-game-cell]:enabled")).toHaveCount(0);
    await a.locator("[data-game-cell]").first().click();
    await expect(b.locator(".game-cell--occupied")).toHaveCount(3);
    await assertAccessible(b, testInfo, "public-match");
    a.once("dialog", (dialog) => {
      void dialog.accept();
    });
    await a.getByText("Leave room", { exact: true }).click();
    await expect(b.getByText("Ben wins")).toBeVisible();
    await b.getByText("Return to lobby", { exact: true }).click();
    await expect(b.getByText("Ready up to play")).toBeVisible();
    await b.getByText("Leave room", { exact: true }).click();
    await expect(c.getByText("Create room", { exact: true })).toBeVisible();
  } finally {
    await Promise.all([a.close(), b.close(), c.close()]);
  }
});

test("a disconnected creator forfeits after the real reconnect window", async ({
  browser,
}) => {
  test.setTimeout(130000);
  const a = await browser.newPage(),
    b = await browser.newPage();
  try {
    await a.goto("/#rooms");
    await a.getByLabel("Public nickname").fill("Alex");
    await a.getByText("Create room", { exact: true }).click();
    await a.getByText("Ready up", { exact: true }).click();
    await b.goto("/#rooms");
    await b.getByLabel("Public nickname").fill("Sam");
    await b.getByText("Join", { exact: true }).click();
    await b.getByText("Ready up", { exact: true }).click();
    await expect(a.getByText("Your turn")).toBeVisible();
    const started = Date.now();
    await a.close();
    await expect(b.getByText(/^Offline /)).toBeVisible();
    await expect(b.getByText("Sam wins")).toBeVisible({ timeout: 105000 });
    expect(Date.now() - started).toBeGreaterThanOrEqual(89000);
    await b.getByText("Leave room", { exact: true }).click();
    await expect(b.getByText("Create room", { exact: true })).toBeVisible();
  } finally {
    await Promise.all([a.close(), b.close()]);
  }
});
