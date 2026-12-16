import AxeBuilder from "@axe-core/playwright";
import {
  expect,
  type Locator,
  type Page,
  type TestInfo,
} from "@playwright/test";

import { TEST_ONLY_SECRETS } from "./test-secrets.mjs";

export const BASE_URL = "http://localhost:4173";
export const ADMIN_USERNAME = "Admin";
export const PLAYER_USERNAME = "Player One";
export const LOBBY_SPECTATOR_USERNAME = "Lobby Spectator";
export const LATE_SPECTATOR_USERNAME = "Late Spectator";

export type PageGuard = Readonly<{
  assertClean: () => void;
}>;

export function guardPage(page: Page): PageGuard {
  const unexpected: string[] = [];
  page.on("pageerror", (error) => {
    unexpected.push(`pageerror:${error.name}`);
  });
  page.on("console", (message) => {
    if (message.type() === "error" || message.type() === "warning") {
      unexpected.push(`console:${message.type()}:${message.text()}`);
    }
  });
  return {
    assertClean() {
      expect(unexpected).toEqual([]);
    },
  };
}

export async function expectConnected(page: Page): Promise<void> {
  await expect(
    page.getByText("Connected", { exact: true }).first(),
  ).toBeVisible();
}

export async function openInvitation(page: Page): Promise<void> {
  await page.goto(`/join#invite=${TEST_ONLY_SECRETS.invitationToken}`);
  await expect(page).toHaveURL(`${BASE_URL}/join`);
}

export async function requestAdmission(
  page: Page,
  username: string,
): Promise<void> {
  await openInvitation(page);
  await expect(
    page.getByRole("heading", { name: "Request admission" }),
  ).toBeVisible();
  await page.getByLabel("Username").fill(username);
  await page.getByRole("button", { name: "Ask to join" }).click();
  await expect(
    page.getByRole("heading", { name: "Waiting for host approval" }),
  ).toBeVisible();
}

export async function decideAdmission(
  adminPage: Page,
  username: string,
  decision: "Accept" | "Deny",
): Promise<void> {
  const item = adminPage.locator(".pending-item").filter({ hasText: username });
  await expect(item).toBeVisible();
  await item.getByRole("button", { name: decision }).click();
  await expect(item).toHaveCount(0);
}

export function gameCell(page: Page, row: number, column: number): Locator {
  return page.getByRole("button", {
    name: new RegExp(
      `^Row ${String(row + 1)}, column ${String(column + 1)}\\.`,
      "u",
    ),
  });
}

export async function currentPlayerName(page: Page): Promise<string> {
  const current = page.locator('[data-current-turn="true"]');
  await expect(current).toBeVisible();
  return (await current.locator("strong").first().innerText()).trim();
}

export async function activateWithoutOptimism(
  page: Page,
  row: number,
  column: number,
): Promise<void> {
  const labels = await gameCell(page, row, column).evaluate((element) => {
    const button = element as HTMLButtonElement;
    const before = button.getAttribute("aria-label");
    button.click();
    return { before, after: button.getAttribute("aria-label") };
  });
  expect(labels.after).toBe(labels.before);
}

export async function expectOwned(
  page: Page,
  row: number,
  column: number,
  username: string,
  count: number,
): Promise<void> {
  await expect(gameCell(page, row, column)).toHaveAttribute(
    "aria-label",
    new RegExp(
      `Owned by ${escapeRegExp(username)}, ${String(count)} ${count === 1 ? "orb" : "orbs"}`,
      "u",
    ),
  );
}

export async function expectEmpty(
  page: Page,
  row: number,
  column: number,
): Promise<void> {
  await expect(gameCell(page, row, column)).toHaveAttribute(
    "aria-label",
    /\. Empty\./u,
  );
}

export async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const dimensions = await page.evaluate(() => ({
    clientWidth: document.documentElement.clientWidth,
    scrollWidth: document.documentElement.scrollWidth,
  }));
  expect(dimensions.scrollWidth).toBeLessThanOrEqual(dimensions.clientWidth);
}

export async function assertAccessible(
  page: Page,
  testInfo: TestInfo,
  label: string,
): Promise<void> {
  const result = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  const fingerprints = result.violations.map((violation) => ({
    id: violation.id,
    impact: violation.impact,
    targets: violation.nodes.map((node) => node.target),
  }));
  await testInfo.attach(`${label}-axe`, {
    body: Buffer.from(JSON.stringify(fingerprints, null, 2)),
    contentType: "application/json",
  });
  expect(
    fingerprints.filter(
      ({ impact }) => impact === "serious" || impact === "critical",
    ),
  ).toEqual([]);
}

export async function captureVisual(
  page: Page,
  testInfo: TestInfo,
  label: string,
): Promise<void> {
  await page.screenshot({
    path: testInfo.outputPath(`${label}.png`),
    fullPage: true,
  });
}

export async function setReady(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Set Ready" }).click();
  await expect(page.getByText("Ready to play", { exact: true })).toBeVisible();
}

export async function startMatch(
  adminPage: Page,
  playerPage: Page,
): Promise<void> {
  await setReady(playerPage);
  await setReady(adminPage);
  const start = adminPage.getByRole("button", { name: "Start Game" });
  await expect(start).toBeEnabled();
  await start.click();
  await expect(adminPage.getByLabel("Chain Reaction game board")).toBeVisible();
  await expect(
    playerPage.getByLabel("Chain Reaction game board"),
  ).toBeVisible();
}

export async function playCurrentMove(
  observer: Page,
  pagesByUsername: ReadonlyMap<string, Page>,
  coordinatesByUsername: ReadonlyMap<string, readonly [number, number]>,
): Promise<string> {
  const username = await currentPlayerName(observer);
  const page = pagesByUsername.get(username);
  const coordinates = coordinatesByUsername.get(username);
  if (page === undefined || coordinates === undefined) {
    throw new Error(`No E2E actor mapping for ${username}.`);
  }
  await gameCell(page, coordinates[0], coordinates[1]).click();
  return username;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}
