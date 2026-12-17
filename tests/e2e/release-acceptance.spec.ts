import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import {
  ADMIN_USERNAME,
  BASE_URL,
  LATE_SPECTATOR_USERNAME,
  LOBBY_SPECTATOR_USERNAME,
  PLAYER_USERNAME,
  activateWithoutOptimism,
  assertAccessible,
  captureVisual,
  currentPlayerName,
  decideAdmission,
  expectConnected,
  expectEmpty,
  expectNoHorizontalOverflow,
  expectOwned,
  gameCell,
  guardPage,
  openInvitation,
  requestAdmission,
  setReady,
  startMatch,
  type PageGuard,
} from "./helpers";
import { TEST_ONLY_SECRETS } from "./test-secrets.mjs";

const APPLICATION_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self' ws: wss:; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";

test.describe.serial("Stage 9A release acceptance", () => {
  let adminContext: BrowserContext;
  let deniedContext: BrowserContext;
  let playerContext: BrowserContext;
  let lobbySpectatorContext: BrowserContext;
  let lateSpectatorContext: BrowserContext;
  let adminPage: Page;
  let deniedPage: Page;
  let playerPage: Page;
  let lobbySpectatorPage: Page;
  let lateSpectatorPage: Page;
  const guards: PageGuard[] = [];

  const guard = (page: Page): Page => {
    guards.push(guardPage(page));
    return page;
  };

  test.beforeAll(async ({ browser }) => {
    const viewport = { width: 1_366, height: 768 };
    adminContext = await browser.newContext({ viewport });
    deniedContext = await browser.newContext({ viewport });
    playerContext = await browser.newContext({ viewport });
    lobbySpectatorContext = await browser.newContext({ viewport });
    lateSpectatorContext = await browser.newContext({ viewport });
    adminPage = guard(await adminContext.newPage());
    deniedPage = guard(await deniedContext.newPage());
  });

  test.afterEach(() => {
    for (const pageGuard of guards) {
      pageGuard.assertClean();
    }
  });

  test.afterAll(async () => {
    await Promise.all([
      adminContext.close(),
      deniedContext.close(),
      playerContext.close(),
      lobbySpectatorContext.close(),
      lateSpectatorContext.close(),
    ]);
  });

  test("production routes, headers, invitation privacy, and host-offline flow", async ({
    browser,
    request,
  }, testInfo) => {
    const root = await request.get("/");
    expect(root.status()).toBe(200);
    expect(root.headers()["content-security-policy"]).toBe(APPLICATION_CSP);
    expect(await root.text()).toContain('<div id="root"></div>');

    const landingContext = await browser.newContext();
    const landingPage = guard(await landingContext.newPage());
    await landingPage.goto("/");
    await expect(
      landingPage.getByRole("heading", { name: "Chain Reaction" }),
    ).toBeVisible();
    await landingContext.close();

    const health = await request.get("/api/health");
    expect(health.status()).toBe(200);
    expect(await health.json()).toEqual({
      status: "ok",
      service: "chain-reaction-omp",
      milestone: 8,
    });
    expect(health.headers()["content-security-policy"]).toBe(
      "default-src 'none'; frame-ancestors 'none'",
    );
    expect(health.headers()["cache-control"]).toBe("no-store");
    expect(health.headers()["referrer-policy"]).toBe("no-referrer");
    expect(health.headers()["x-content-type-options"]).toBe("nosniff");

    const adminResponse = await adminPage.goto("/private-host");
    expect(adminResponse?.status()).toBe(200);
    expect(adminResponse?.headers()["content-security-policy"]).toBe(
      APPLICATION_CSP,
    );
    expect(adminResponse?.headers()["referrer-policy"]).toBe("no-referrer");
    await expect(
      adminPage.getByRole("heading", { name: "Admin sign in" }),
    ).toBeVisible();
    await adminPage.reload();
    await expect(
      adminPage.getByRole("heading", { name: "Admin sign in" }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(adminPage);
    await assertAccessible(adminPage, testInfo, "administrator-login");
    await captureVisual(adminPage, testInfo, "administrator-login-1366x768");

    const directContext = await browser.newContext();
    const directPage = guard(await directContext.newPage());
    await directPage.goto("/join");
    await expect(
      directPage.getByRole("heading", { name: "Invitation unavailable" }),
    ).toBeVisible();
    await directPage.reload();
    await expect(
      directPage.getByRole("heading", { name: "Invitation unavailable" }),
    ).toBeVisible();
    await directContext.close();

    const unexpectedJoin = await request.get(
      "/join?state=unavailable&unexpected=true",
    );
    expect(unexpectedJoin.status()).toBe(404);
    expect(await unexpectedJoin.json()).toEqual({
      error: "Invitation unavailable",
    });

    const invalidContext = await browser.newContext();
    const invalidPage = guard(await invalidContext.newPage());
    await invalidPage.goto("/join/invalid-invitation");
    await expect(invalidPage).toHaveURL(`${BASE_URL}/join?state=unavailable`);
    await expect(
      invalidPage.getByRole("heading", { name: "Invitation unavailable" }),
    ).toBeVisible();
    await expect(invalidPage.getByText("Playing", { exact: true })).toHaveCount(
      0,
    );
    await invalidPage.goto("/join#invite=invalid");
    await expect(invalidPage).toHaveURL(BASE_URL + "/join?state=unavailable");
    await invalidContext.close();

    const previewContext = await browser.newContext();
    const previewPage = guard(await previewContext.newPage());
    const previewResponse = await previewPage.goto("/__ui-preview");
    expect(previewResponse?.status()).toBe(200);
    await expect(
      previewPage.getByRole("heading", { name: "Page not found" }),
    ).toBeVisible();
    await expect(
      previewPage.getByText("UI preview", { exact: true }),
    ).toHaveCount(0);
    await previewContext.close();

    await openInvitation(deniedPage);
    await expect(
      deniedPage.getByRole("heading", { name: "The host is offline" }),
    ).toBeVisible();
    await expect(
      deniedPage.getByRole("button", {
        name: "Admission unavailable while host is offline",
      }),
    ).toBeDisabled();
    await expect(deniedPage.getByLabel("Username")).toHaveCount(0);
    await expect(deniedPage.getByText("Approved participants")).toHaveCount(0);
    await deniedPage.setViewportSize({ width: 1_024, height: 640 });
    await expectNoHorizontalOverflow(deniedPage);
    await assertAccessible(deniedPage, testInfo, "guest-host-offline");
    await captureVisual(deniedPage, testInfo, "guest-host-offline-1024x640");
    await deniedPage.setViewportSize({ width: 1_366, height: 768 });

    const html = await (await request.get("/admin")).text();
    const scriptSources = [...html.matchAll(/<script[^>]+src="([^"]+)"/gu)].map(
      (match) => match[1],
    );
    expect(scriptSources.length).toBeGreaterThan(0);
    const builtText = [html];
    for (const source of scriptSources) {
      if (source !== undefined) {
        builtText.push(await (await request.get(source)).text());
      }
    }
    const serializedBuild = builtText.join("\n");
    for (const secret of Object.values(TEST_ONLY_SECRETS)) {
      expect(serializedBuild).not.toContain(secret);
    }
    expect(await adminPage.evaluate(() => localStorage.length)).toBe(0);
    expect(await adminPage.evaluate(() => sessionStorage.length)).toBe(0);
  });

  test("administrator authentication, admission, lobby, real match, reconnect, hold, and victory", async ({
    browser: _browser,
  }, testInfo) => {
    const passphrase = adminPage.getByLabel("Administrator passphrase");
    await adminPage.keyboard.press("Tab");
    await expect(passphrase).toBeFocused();
    await expect
      .poll(() =>
        passphrase.evaluate((element) => {
          const style = getComputedStyle(element);
          return `${style.outlineWidth} ${style.outlineStyle}`;
        }),
      )
      .toBe("3px solid");
    await passphrase.fill(TEST_ONLY_SECRETS.administratorPassphrase);
    await passphrase.press("Enter");
    await expect(
      adminPage.getByRole("heading", { name: `Welcome, ${ADMIN_USERNAME}` }),
    ).toBeVisible();
    await expectConnected(adminPage);

    const adminCookie = (await adminContext.cookies()).find(
      ({ name }) => name === "__Host-chain-admin",
    );
    expect(adminCookie).toMatchObject({
      httpOnly: true,
      secure: true,
      sameSite: "Strict",
      path: "/",
    });
    expect(adminCookie?.value).not.toBe(
      TEST_ONLY_SECRETS.administratorPassphrase,
    );

    await expect(
      deniedPage.getByRole("heading", { name: "Request admission" }),
    ).toBeVisible();
    await deniedPage.getByLabel("Username").fill("Denied Guest");
    await deniedPage.getByRole("button", { name: "Ask to join" }).click();
    await expect(
      deniedPage.getByRole("heading", { name: "Waiting for host approval" }),
    ).toBeVisible();
    await decideAdmission(adminPage, "Denied Guest", "Deny");
    await expect(
      deniedPage.getByRole("heading", { name: "Request not approved" }),
    ).toBeVisible();

    playerPage = guard(await playerContext.newPage());
    await requestAdmission(playerPage, PLAYER_USERNAME);
    await decideAdmission(adminPage, PLAYER_USERNAME, "Accept");
    await expect(
      playerPage.getByRole("heading", { name: `Hello, ${PLAYER_USERNAME}` }),
    ).toBeVisible();
    await expectConnected(playerPage);

    lobbySpectatorPage = guard(await lobbySpectatorContext.newPage());
    await requestAdmission(lobbySpectatorPage, LOBBY_SPECTATOR_USERNAME);
    await decideAdmission(adminPage, LOBBY_SPECTATOR_USERNAME, "Accept");
    await expect(
      lobbySpectatorPage.getByRole("heading", {
        name: `Hello, ${LOBBY_SPECTATOR_USERNAME}`,
      }),
    ).toBeVisible();
    await lobbySpectatorPage
      .getByLabel("Role for the next match")
      .selectOption("SPECTATING");
    await expect(
      lobbySpectatorPage
        .getByText("Ready not required", { exact: true })
        .first(),
    ).toBeVisible();

    const start = adminPage.getByRole("button", { name: "Start Game" });
    await expect(start).toBeDisabled();
    await expect(
      adminPage.getByText(/Administrator role: Playing/u),
    ).toBeVisible();
    await setReady(playerPage);
    await playerPage
      .getByLabel("Role for the next match")
      .selectOption("SPECTATING");
    await expect(
      playerPage.getByRole("button", { name: "Set Ready" }),
    ).toHaveCount(0);
    await playerPage
      .getByLabel("Role for the next match")
      .selectOption("PLAYING");
    await expect(
      playerPage.getByText("Not ready", { exact: true }),
    ).toBeVisible();

    await assertAccessible(adminPage, testInfo, "administrator-lobby");
    await captureVisual(adminPage, testInfo, "administrator-lobby-1366x768");
    await setReady(playerPage);
    await setReady(adminPage);
    const requirements = adminPage.getByRole("list", {
      name: "Game-start requirements",
    });
    await expect(requirements.locator("li")).toHaveCount(4);
    await expect(
      requirements.locator("li", { hasText: "not yet satisfied" }),
    ).toHaveCount(0);
    await expect(start).toBeEnabled();
    await start.click();

    for (const page of [adminPage, playerPage, lobbySpectatorPage]) {
      await expect(page.getByLabel("Chain Reaction game board")).toBeVisible();
      await expect(page.locator("[data-game-cell]")).toHaveCount(66);
      await expect(page.locator(".match-player-row")).toHaveCount(2);
      await expectEmpty(page, 0, 0);
    }
    const geometry = await adminPage
      .locator("[data-game-cell]")
      .first()
      .evaluate((cell) => {
        const rect = cell.getBoundingClientRect();
        const parent = cell.parentElement;
        if (parent === null) {
          throw new Error("Board cell has no grid parent.");
        }
        const columns = getComputedStyle(parent)
          .gridTemplateColumns.split(" ")
          .filter(Boolean).length;
        return { width: rect.width, height: rect.height, columns };
      });
    expect(geometry.columns).toBe(11);
    expect(Math.abs(geometry.width - geometry.height)).toBeLessThan(1);
    const colours = await adminPage
      .locator(".match-player-row__colour")
      .evaluateAll((nodes) =>
        nodes.map((node) =>
          getComputedStyle(node).getPropertyValue("--player-colour").trim(),
        ),
      );
    expect(colours).toHaveLength(2);
    expect(colours.every((colour) => /^#[0-9A-F]{6}$/u.test(colour))).toBe(
      true,
    );
    expect(new Set(colours).size).toBe(2);
    await expect(
      adminPage
        .locator(".match-player-row")
        .filter({ hasText: ADMIN_USERNAME }),
    ).toBeVisible();
    await expect(
      lobbySpectatorPage.getByText("Spectating", { exact: true }).first(),
    ).toBeVisible();
    await expect(
      lobbySpectatorPage.locator("[data-game-cell]:enabled"),
    ).toHaveCount(0);

    await adminPage.setViewportSize({ width: 1_024, height: 640 });
    await expectNoHorizontalOverflow(adminPage);
    await assertAccessible(adminPage, testInfo, "running-match");
    await captureVisual(adminPage, testInfo, "running-board-1024x640");
    await adminPage.setViewportSize({ width: 1_366, height: 768 });

    const firstPlayer = await currentPlayerName(adminPage);
    const secondPlayer =
      firstPlayer === ADMIN_USERNAME ? PLAYER_USERNAME : ADMIN_USERNAME;
    let pagesByUsername = new Map<string, Page>([
      [ADMIN_USERNAME, adminPage],
      [PLAYER_USERNAME, playerPage],
    ]);
    const firstPage = pagesByUsername.get(firstPlayer);
    if (firstPage === undefined) {
      throw new Error(
        "The randomized first player was not an active E2E participant.",
      );
    }
    await activateWithoutOptimism(firstPage, 0, 0);
    for (const page of [adminPage, playerPage, lobbySpectatorPage]) {
      await expectOwned(page, 0, 0, firstPlayer, 1);
    }
    await expect.poll(() => currentPlayerName(adminPage)).toBe(secondPlayer);

    lateSpectatorPage = guard(await lateSpectatorContext.newPage());
    await requestAdmission(lateSpectatorPage, LATE_SPECTATOR_USERNAME);
    await decideAdmission(adminPage, LATE_SPECTATOR_USERNAME, "Accept");
    await expect(
      lateSpectatorPage.getByLabel("Chain Reaction game board"),
    ).toBeVisible();
    await expect(
      lateSpectatorPage.locator(".spectator-row").filter({
        hasText: LATE_SPECTATOR_USERNAME,
      }),
    ).toBeVisible();
    await expect(
      lateSpectatorPage.locator("[data-game-cell]:enabled"),
    ).toHaveCount(0);

    if (secondPlayer === ADMIN_USERNAME) {
      await gameCell(adminPage, 0, 1).click();
      await expectOwned(playerPage, 0, 1, ADMIN_USERNAME, 1);
      await expect
        .poll(() => currentPlayerName(adminPage))
        .toBe(PLAYER_USERNAME);
    }

    await playerPage.close();
    await expect(
      adminPage.getByText(`Waiting for ${PLAYER_USERNAME} to reconnect.`),
    ).toBeVisible();
    await expect(adminPage.locator("[data-game-cell]:enabled")).toHaveCount(0);
    await expect(
      adminPage.getByRole("button", { name: "End Game" }),
    ).toBeVisible();
    playerPage = guard(await playerContext.newPage());
    await playerPage.goto("/join");
    await expect(
      playerPage.getByLabel("Chain Reaction game board"),
    ).toBeVisible();
    await expect
      .poll(() => currentPlayerName(playerPage))
      .toBe(PLAYER_USERNAME);

    const duplicatePage = guard(await playerContext.newPage());
    await duplicatePage.goto("/join");
    await expect(
      duplicatePage.getByText(
        "This game session is already open in another tab.",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(duplicatePage.locator("[data-game-cell]:enabled")).toHaveCount(
      0,
    );
    await duplicatePage.close();
    await expectConnected(playerPage);

    if (secondPlayer === PLAYER_USERNAME) {
      await gameCell(playerPage, 0, 1).click();
      await expectOwned(adminPage, 0, 1, PLAYER_USERNAME, 1);
    }
    await expect.poll(() => currentPlayerName(playerPage)).toBe(firstPlayer);

    pagesByUsername = new Map([
      [ADMIN_USERNAME, adminPage],
      [PLAYER_USERNAME, playerPage],
    ]);
    const finalActorPage = pagesByUsername.get(firstPlayer);
    if (finalActorPage === undefined) {
      throw new Error("The final E2E actor page was unavailable.");
    }
    const opponentCellBefore = await gameCell(
      finalActorPage,
      0,
      1,
    ).getAttribute("aria-label");
    await expect(gameCell(finalActorPage, 0, 1)).toBeDisabled();
    await gameCell(finalActorPage, 0, 1).evaluate((element) => {
      element.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await expect(gameCell(finalActorPage, 0, 1)).toHaveAttribute(
      "aria-label",
      opponentCellBefore ?? "",
    );
    await expect.poll(() => currentPlayerName(playerPage)).toBe(firstPlayer);
    await expect(finalActorPage.getByRole("alert")).toHaveCount(0);

    await adminPage.close();
    await expect(
      playerPage.getByText(
        "Game paused — waiting for the administrator to reconnect.",
      ),
    ).toBeVisible();
    await expect(
      playerPage.getByText(/The match will return to the lobby in 2:\d{2}/u),
    ).toBeVisible();
    await expect(playerPage.locator("[data-game-cell]:enabled")).toHaveCount(0);
    await playerPage.setViewportSize({ width: 1_024, height: 640 });
    await expectNoHorizontalOverflow(playerPage);
    await captureVisual(playerPage, testInfo, "administrator-hold-1024x640");
    await playerPage.setViewportSize({ width: 1_366, height: 768 });

    adminPage = guard(await adminContext.newPage());
    await adminPage.goto("/private-host");
    await expect(
      adminPage.getByLabel("Chain Reaction game board"),
    ).toBeVisible();
    await expectConnected(adminPage);
    await expect(
      adminPage.getByText(
        "Game paused — waiting for the administrator to reconnect.",
      ),
    ).toHaveCount(0);
    await expect.poll(() => currentPlayerName(adminPage)).toBe(firstPlayer);
    await expectOwned(adminPage, 0, 0, firstPlayer, 1);
    await expectOwned(adminPage, 0, 1, secondPlayer, 1);

    pagesByUsername = new Map([
      [ADMIN_USERNAME, adminPage],
      [PLAYER_USERNAME, playerPage],
    ]);
    const winningPage = pagesByUsername.get(firstPlayer);
    if (winningPage === undefined) {
      throw new Error("The winning E2E actor page was unavailable.");
    }
    const traveller = lobbySpectatorPage
      .locator("[data-traveller-key]")
      .first()
      .waitFor({ state: "attached", timeout: 2_000 });
    await activateWithoutOptimism(winningPage, 0, 0);
    await traveller;
    await expect(
      lobbySpectatorPage.locator("[data-game-cell]:enabled"),
    ).toHaveCount(0);
    await expectOwned(lobbySpectatorPage, 0, 1, firstPlayer, 2);
    await expectOwned(lobbySpectatorPage, 1, 0, firstPlayer, 1);
    await expect(
      lobbySpectatorPage.locator("[data-traveller-key]"),
    ).toHaveCount(0);

    const winnerHeading = `${firstPlayer} wins!`;
    await expect(
      adminPage
        .getByRole("dialog")
        .getByRole("heading", { name: winnerHeading }),
    ).toBeVisible();
    await expect(
      playerPage
        .getByRole("dialog")
        .getByRole("heading", { name: winnerHeading }),
    ).toBeVisible();
    await expect(
      playerPage.getByRole("button", { name: "Return to Lobby" }),
    ).toHaveCount(0);
    await expect(adminPage.locator("[data-game-cell]:enabled")).toHaveCount(0);
    await assertAccessible(adminPage, testInfo, "winner-dialog");
    await captureVisual(adminPage, testInfo, "winner-dialog-1366x768");

    const returnButton = adminPage.getByRole("button", {
      name: "Return to Lobby",
    });
    const remainedUntilResponse = await returnButton.evaluate((element) => {
      (element as HTMLButtonElement).click();
      return document.querySelector('[role="dialog"]') !== null;
    });
    expect(remainedUntilResponse).toBe(true);
    await expect(
      adminPage.getByRole("heading", { name: `Welcome, ${ADMIN_USERNAME}` }),
    ).toBeVisible();
    await expect(
      playerPage.getByRole("heading", { name: `Hello, ${PLAYER_USERNAME}` }),
    ).toBeVisible();
    await expect(
      playerPage.getByText("Not ready", { exact: true }),
    ).toBeVisible();
    await expect(
      lobbySpectatorPage
        .getByText("Ready not required", { exact: true })
        .first(),
    ).toBeVisible();
    await expect(
      lateSpectatorPage
        .getByText("Ready not required", { exact: true })
        .first(),
    ).toBeVisible();
    await lateSpectatorPage
      .getByLabel("Role for the next match")
      .selectOption("PLAYING");
    await expect(
      lateSpectatorPage.getByRole("button", { name: "Set Ready" }),
    ).toBeVisible();
    await lateSpectatorPage
      .getByLabel("Role for the next match")
      .selectOption("SPECTATING");
    await expect(
      lateSpectatorPage
        .getByText("Ready not required", { exact: true })
        .first(),
    ).toBeVisible();
  });

  test("reduced-motion cascade completes and administrator abort cancels a later real cascade", async ({
    browser: _browser,
  }, testInfo) => {
    await lateSpectatorPage.emulateMedia({ reducedMotion: "reduce" });
    await startMatch(adminPage, playerPage);

    const pagesByUsername = new Map<string, Page>([
      [ADMIN_USERNAME, adminPage],
      [PLAYER_USERNAME, playerPage],
    ]);
    const adminMoves: readonly (readonly [number, number])[] = [
      [5, 10],
      [4, 10],
      [3, 10],
      [2, 10],
      [1, 10],
      [5, 9],
      [4, 9],
      [3, 9],
    ];
    let adminMoveIndex = 0;

    const playAndAdvance = async (
      username: string,
      row: number,
      column: number,
    ): Promise<void> => {
      const page = pagesByUsername.get(username);
      if (page === undefined) {
        throw new Error(`Missing active E2E page for ${username}.`);
      }
      await expect.poll(() => currentPlayerName(adminPage)).toBe(username);
      await gameCell(page, row, column).click();
      await expect.poll(() => currentPlayerName(adminPage)).not.toBe(username);
    };

    const playAdministratorTurn = async (): Promise<void> => {
      const coordinates = adminMoves[adminMoveIndex];
      adminMoveIndex += 1;
      if (coordinates === undefined) {
        throw new Error(
          "The reduced-motion journey exhausted safe admin cells.",
        );
      }
      await playAndAdvance(ADMIN_USERNAME, coordinates[0], coordinates[1]);
    };

    let playerEdgePlacements = 0;
    while (playerEdgePlacements < 2) {
      const current = await currentPlayerName(adminPage);
      if (current === PLAYER_USERNAME) {
        await playAndAdvance(PLAYER_USERNAME, 5, 5);
        playerEdgePlacements += 1;
      } else {
        await playAdministratorTurn();
      }
    }
    await expectOwned(lateSpectatorPage, 5, 5, PLAYER_USERNAME, 2);
    const reducedMotionNames = await gameCell(lateSpectatorPage, 5, 5)
      .locator("[data-orb-motion]")
      .evaluateAll((nodes) =>
        nodes.map((node) => getComputedStyle(node).animationName),
      );
    expect(reducedMotionNames).toEqual(["none", "none"]);
    await lateSpectatorPage.setViewportSize({ width: 1_024, height: 640 });
    await expectNoHorizontalOverflow(lateSpectatorPage);
    await assertAccessible(
      lateSpectatorPage,
      testInfo,
      "reduced-motion-running",
    );
    await captureVisual(
      lateSpectatorPage,
      testInfo,
      "reduced-motion-running-1024x640",
    );
    await lateSpectatorPage.setViewportSize({ width: 1_366, height: 768 });

    let firstCascadePlacements = 0;
    while (firstCascadePlacements < 2) {
      const current = await currentPlayerName(adminPage);
      if (current === PLAYER_USERNAME) {
        if (firstCascadePlacements === 1) {
          const traveller = lobbySpectatorPage
            .locator("[data-traveller-key]")
            .first()
            .waitFor({ state: "attached", timeout: 2_000 });
          await gameCell(playerPage, 0, 0).click();
          await traveller;
          await expect(
            lobbySpectatorPage.locator("[data-game-cell]:enabled"),
          ).toHaveCount(0);
          await expect
            .poll(() => currentPlayerName(adminPage))
            .not.toBe(PLAYER_USERNAME);
        } else {
          await playAndAdvance(PLAYER_USERNAME, 0, 0);
        }
        firstCascadePlacements += 1;
      } else {
        await playAdministratorTurn();
      }
    }
    await expectEmpty(lateSpectatorPage, 0, 0);
    await expectOwned(lateSpectatorPage, 0, 1, PLAYER_USERNAME, 1);
    await expectOwned(lateSpectatorPage, 1, 0, PLAYER_USERNAME, 1);
    await expect(lateSpectatorPage.locator("[data-traveller-key]")).toHaveCount(
      0,
    );

    let secondCascadePlacements = 0;
    while (secondCascadePlacements < 1) {
      const current = await currentPlayerName(adminPage);
      if (current === PLAYER_USERNAME) {
        await playAndAdvance(PLAYER_USERNAME, 0, 0);
        secondCascadePlacements += 1;
      } else {
        await playAdministratorTurn();
      }
    }
    while ((await currentPlayerName(adminPage)) !== PLAYER_USERNAME) {
      await playAdministratorTurn();
    }

    await adminPage.getByRole("button", { name: "End Game" }).click();
    const confirmation = adminPage.getByRole("dialog", {
      name: "End the current game for everyone?",
    });
    await expect(confirmation).toBeVisible();
    const traveller = lobbySpectatorPage
      .locator("[data-traveller-key]")
      .first()
      .waitFor({ state: "attached", timeout: 2_000 });
    await gameCell(playerPage, 0, 0).click();
    await traveller;
    await confirmation.getByRole("button", { name: "End Game" }).click();

    await expect(
      adminPage.getByRole("heading", { name: `Welcome, ${ADMIN_USERNAME}` }),
    ).toBeVisible();
    await expect(
      playerPage.getByRole("heading", { name: `Hello, ${PLAYER_USERNAME}` }),
    ).toBeVisible();
    await expect(
      lobbySpectatorPage.locator("[data-traveller-key]"),
    ).toHaveCount(0);
    await playerPage.waitForTimeout(400);
    await expect(
      playerPage.getByLabel("Chain Reaction game board"),
    ).toHaveCount(0);
    await expect(
      playerPage.getByText("Not ready", { exact: true }),
    ).toBeVisible();
    await expect(
      adminPage.getByText("Not ready", { exact: true }),
    ).toBeVisible();
  });

  test("real three-minute administrator timeout abort preserves approved identities", async ({
    browser: _browser,
  }, testInfo) => {
    test.setTimeout(220_000);
    await startMatch(adminPage, playerPage);
    await adminPage.close();
    await expect(
      playerPage.getByText(
        "Game paused — waiting for the administrator to reconnect.",
      ),
    ).toBeVisible();
    await expect(
      playerPage.getByText(/The match will return to the lobby in 2:\d{2}/u),
    ).toBeVisible();
    await captureVisual(playerPage, testInfo, "extended-administrator-hold");

    await expect(
      playerPage.getByRole("heading", { name: `Hello, ${PLAYER_USERNAME}` }),
    ).toBeVisible({ timeout: 190_000 });
    await expect(playerPage.getByRole("dialog")).toHaveCount(0);
    await expect(
      playerPage.getByText("Not ready", { exact: true }),
    ).toBeVisible();
    await expect(
      lobbySpectatorPage.getByRole("heading", {
        name: `Hello, ${LOBBY_SPECTATOR_USERNAME}`,
      }),
    ).toBeVisible();
    await expect(
      lateSpectatorPage.getByRole("heading", {
        name: `Hello, ${LATE_SPECTATOR_USERNAME}`,
      }),
    ).toBeVisible();
    await expect(
      lateSpectatorPage
        .getByText("Ready not required", { exact: true })
        .first(),
    ).toBeVisible();

    adminPage = guard(await adminContext.newPage());
    await adminPage.goto("/private-host");
    await expect(
      adminPage.getByRole("heading", { name: `Welcome, ${ADMIN_USERNAME}` }),
    ).toBeVisible();
    await expectConnected(adminPage);
    await expect(
      adminPage.getByText("Not ready", { exact: true }),
    ).toBeVisible();
    await assertAccessible(adminPage, testInfo, "post-timeout-lobby");
  });
});
