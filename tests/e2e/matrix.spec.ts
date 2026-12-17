import { test, expect, type Locator } from "@playwright/test";
import { expectNoHorizontalOverflow } from "./helpers";

test("solo, rotation, touch or keyboard, room joining and reconnect", async ({
  page,
  browser,
  hasTouch,
}) => {
  const activate = async (target: Locator) => {
    if (hasTouch) await target.tap();
    else await target.press("Enter");
  };
  await page.goto("/");
  await expectNoHorizontalOverflow(page);
  await activate(page.getByRole("link", { name: "Single player" }));
  const cells = page.locator("[data-game-cell]");
  await expect(cells).toHaveCount(66);
  await expectNoHorizontalOverflow(page);
  const box = await cells.last().boundingBox();
  expect(box?.width).toBeGreaterThanOrEqual(24);
  await activate(cells.last());
  await expect(page.locator(".game-cell--occupied")).toHaveCount(2);
  if (hasTouch) {
    await page.setViewportSize({ width: 800, height: 360 });
    await expectNoHorizontalOverflow(page);
    await page.setViewportSize({ width: 320, height: 640 });
    await expectNoHorizontalOverflow(page);
  }
  await activate(page.getByRole("link", { name: "Home" }));
  await activate(page.getByRole("link", { name: "Multiplayer" }));
  await page.getByLabel("Public nickname").fill("MobilePlayer12345678");
  const enter = page.getByText("Enter lobby");
  await expect(enter).toBeEnabled();
  await activate(enter);
  await activate(page.getByText("Ready up", { exact: true }));
  await expectNoHorizontalOverflow(page);
  const other = await browser.newPage();
  try {
    await other.goto("/#rooms");
    await other.getByText("Enter lobby").click();
    await other.getByText("Ready up", { exact: true }).click();
    await activate(page.getByText("Challenge", { exact: true }));
    await other.getByText("Accept", { exact: true }).click();
    await expect(cells).toHaveCount(66);
    if (await cells.first().isDisabled())
      await other.locator("[data-game-cell]").last().click();
    await expect(cells.first()).toBeEnabled();
    await activate(cells.first());
    await expect(other.locator("[data-game-cell]").first()).toHaveClass(
      /occupied/,
    );
    await page.reload();
    await expect(cells.first()).toHaveClass(/occupied/);
    await expectNoHorizontalOverflow(page);
    page.once("dialog", (dialog) => {
      void dialog.accept();
    });
    await activate(page.getByText("Forfeit", { exact: true }));
    await other.getByText("Return to lobby").click();
    for (const p of [page, other]) {
      await p.getByText("Leave lobby").click();
      await expect(p.getByText("Enter lobby")).toBeVisible();
    }
  } finally {
    await other.close();
  }
});
