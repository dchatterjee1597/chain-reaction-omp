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
  await activate(page.getByRole("link", { name: "Public rooms" }));
  await page.getByLabel("Public nickname").fill("MobilePlayer12345678");
  const create = page.getByRole("button", { name: "Create room" });
  await expect(create).toBeEnabled();
  await activate(create);
  await expect(page.getByText("Ready up to play")).toBeVisible();
  await expectNoHorizontalOverflow(page);
  const other = await browser.newPage();
  try {
    await other.goto("/#rooms");
    await other.getByRole("button", { name: "Join", exact: true }).click();
    await other.getByRole("button", { name: "Ready up" }).click();
    await activate(page.getByRole("button", { name: "Ready up" }));
    await expect(cells.first()).toBeEnabled();
    await activate(cells.first());
    await expect(other.locator(".game-cell--occupied")).toHaveCount(1);
    await page.reload();
    await expect(page.locator(".game-cell--occupied")).toHaveCount(1);
    await expectNoHorizontalOverflow(page);
    page.once("dialog", (dialog) => {
      void dialog.accept();
    });
    await activate(page.getByRole("button", { name: "Leave room" }));
    await expect(create).toBeEnabled();
    await other.getByRole("button", { name: "Leave room" }).click();
    await expect(other.getByText("Create room")).toBeVisible();
  } finally {
    await other.close();
  }
});
