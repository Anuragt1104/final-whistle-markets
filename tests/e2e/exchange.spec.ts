import { expect, test } from "@playwright/test";

test("private replays never replace the canonical live fixture store", async ({ browser }) => {
  const mexico = await browser.newContext();
  const argentina = await browser.newContext();
  const live = await browser.newContext();
  await mexico.request.post("/api/demo", { data: { action: "start", fixtureId: "18192996" } });
  await argentina.request.post("/api/demo", { data: { action: "start", fixtureId: "18202701" } });
  const mexicoMatch = await (await mexico.request.get("/api/fixtures/18192996")).json();
  const argentinaMatch = await (await argentina.request.get("/api/fixtures/18202701")).json();
  const liveBoard = await (await live.request.get("/api/fixtures")).json();
  expect(mexicoMatch.fixture.fixtureId).toBe("18192996");
  expect(argentinaMatch.fixture.fixtureId).toBe("18202701");
  expect(liveBoard.source.mode).toBe("live");
  expect(liveBoard.fixtures.some((fixture: any) => fixture.fixtureId === "18257865" && fixture.homeTeam === "France" && fixture.awayTeam === "England")).toBeTruthy();
  await Promise.all([mexico.close(), argentina.close(), live.close()]);
});

test("two viewers move one shared durable market with revision-safe fills", async ({ browser, baseURL }) => {
  const alice = await browser.newContext();
  const bob = await browser.newContext();
  await alice.request.post("/api/demo", { data: { action: "start", fixtureId: "18192996" } });
  const replayCookie = (await alice.cookies()).find((cookie) => cookie.name === "fwm_replay_session");
  expect(replayCookie).toBeTruthy();
  await bob.addCookies([{ name: replayCookie!.name, value: replayCookie!.value, url: baseURL! }]);
  const match = await (await alice.request.get("/api/fixtures/18192996")).json();
  const market = match.markets.find((item: any) => item.tradable);
  expect(market).toBeTruthy();
  const outcome = market.outcomes[0].id;
  const quoteA = await (await alice.request.post("/api/trades/quote", { data: { marketId: market.marketId, outcome, side: "buy", amount: 10 } })).json();
  const fillA = await alice.request.post("/api/trades", { data: { marketId: market.marketId, outcome, side: "buy", amount: 10, expectedRevision: quoteA.revision, clientOrderId: "pw-alice-1" } });
  expect(fillA.ok()).toBeTruthy();
  const quoteB = await (await bob.request.post("/api/trades/quote", { data: { marketId: market.marketId, outcome, side: "buy", amount: 10 } })).json();
  expect(quoteB.revision).toBe(quoteA.revision + 1);
  const fillB = await bob.request.post("/api/trades", { data: { marketId: market.marketId, outcome, side: "buy", amount: 10, expectedRevision: quoteB.revision, clientOrderId: "pw-bob-1" } });
  expect(fillB.ok()).toBeTruthy();
  await Promise.all([alice.close(), bob.close()]);
});

test("landing page explains the product and opens the real exchange", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /THE MATCH CREATES THE MARKET/i })).toBeVisible();
  await expect(page.getByText("TXLINE TELLS US WHAT HAPPENED")).toBeVisible();
  await expect(page.getByText("TRADERS DECIDE WHAT IT IS WORTH")).toBeVisible();
  await expect(page.getByText("PROOF RELEASES THE MONEY")).toBeVisible();
  const landingOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(landingOverflow).toBeLessThanOrEqual(1);
  await page.getByRole("link", { name: /ENTER LIVE EXCHANGE/i }).click();
  await expect(page).toHaveURL(/\/exchange$/);
  await expect(page.locator(".featured-channel")).toBeVisible();
  const exchangeOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(exchangeOverflow).toBeLessThanOrEqual(1);
});

test("judge story advances from trade to tamper-visible settlement evidence", async ({ page }) => {
  await page.goto("/demo");
  await page.getByRole("button", { name: /RV-01 MEXICO 2 — 3 ENGLAND/i }).click();
  await expect(page).toHaveURL(/\/matches\/18192996/);
  await expect(page.getByText("CAPTURED TXLINE EVENT DATA")).toBeVisible();
  const mobile = (page.viewportSize()?.width ?? 1440) <= 760;
  if (mobile) await page.getByRole("button", { name: "BUY / SELL" }).click();
  await page.locator(".dock-ticket").getByRole("button", { name: /England win/i }).click();
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByText(/shares @ avg/i)).toBeVisible();
  await page.getByRole("button", { name: "Buy", exact: true }).click();
  await expect(page.getByText(/Bought .* England win shares/i)).toBeVisible();

  await page.getByLabel("Jump to replay moment").selectOption("england_goal");
  const eventSurface = mobile ? page.locator(".mobile-event-ticker") : page.locator(".event-rail");
  await expect(eventSurface.getByText(/England GOAL/)).toBeVisible();
  await expect(page.getByText(/APPLIED 26 RECORDS \/ SEQ START → 338/)).toBeVisible();
  await page.getByLabel("Jump to replay moment").selectOption("game_finalised");
  await expect(eventSurface.getByText(/FULL TIME \/ PROOF READY/)).toBeVisible();
  await page.getByRole("button", { name: /Settle from TxLINE proof/i }).click();
  await Promise.all([
    page.waitForURL(/\/receipts\/[^/]+$/, { timeout: 15_000 }),
    page.getByRole("link", { name: /Proof receipt/i }).click(),
  ]);
  await expect(page.getByRole("heading", { name: "SETTLEMENT PROOF THEATER" })).toBeVisible({ timeout: 20_000 });
  await page.getByTestId("tamper-proof").click();
  await expect(page.getByTestId("tamper-verdict")).toContainText("PROOF REJECTED AT PROVEN STATS");
  await expect(page.locator('[data-stage="proven_stats"]')).toHaveAttribute("data-state", "failed");
  await page.getByRole("button", { name: "RECORDED DEVNET CPI" }).click();
  await expect(page.getByTestId("recorded-devnet-evidence")).toContainText("NON-AUTHORITY SETTLE + CPI");
});
