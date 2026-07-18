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

test("two viewers move one shared durable market with revision-safe fills", async ({ browser }) => {
  const alice = await browser.newContext();
  const bob = await browser.newContext();
  const board = await (await alice.request.get("/api/fixtures")).json();
  const market = board.fixtures.flatMap((fixture: any) => fixture.markets).find((item: any) => item.tradable);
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

test("broadcast UI has no horizontal mobile overflow", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".featured-channel")).toBeVisible();
  await expect(page.locator(".featured-channel h1")).toContainText(/France/i);
  await expect(page.locator(".featured-channel h1")).toContainText(/England/i);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
