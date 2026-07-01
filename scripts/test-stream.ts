/* eslint-disable no-console */
// Live-stream path tests: SSE frame parsing, home/away normalization, and the
// full pipe (raw SSE text → parser → normalizeLiveFrame → store.ingestEvent)
// exercised with REAL captured frames from a TxLINE match stream
// (Mexico vs Ecuador, fixture 18179759). Run: npm run test:stream

process.env.TXLINE_SOURCE = "replay";

import { SseParser } from "../lib/txline/liveClient";
import { normalizeLiveFrame } from "../lib/liveEngine";
import { getStore } from "../lib/store";
import { gameStateLabel } from "../lib/stats";

let passed = 0;
let failed = 0;
function assert(name: string, cond: boolean, detail = "") {
  if (cond) {
    passed++;
    console.log(`  ✓ ${name}`);
  } else {
    failed++;
    console.error(`  ✗ ${name} ${detail}`);
  }
}

// ── SseParser ────────────────────────────────────────────────────────────────
console.log("\nSseParser:");
{
  const p = new SseParser();
  // frame split across chunks, plus a heartbeat, plus CRLF framing
  const a = p.push('id: 1782871617326:0\ndata: {"Seq":88,"Ac');
  assert("incomplete frame emits nothing", a.length === 0);
  const b = p.push('tion":"x"}\n\nevent: heartbeat\ndata: {"Ts":1}\n\n');
  assert("split frame + heartbeat both parsed", b.length === 2, `got ${b.length}`);
  assert("id captured", b[0].id === "1782871617326:0");
  assert("data reassembled across chunks", JSON.parse(b[0].data!).Seq === 88);
  assert("heartbeat event tagged", b[1].event === "heartbeat");
  const c = p.push("id: 5\r\ndata: {}\r\n\r\n");
  assert("CRLF framing tolerated", c.length === 1 && c[0].id === "5");
}

// ── normalizeLiveFrame: home/away mapping ────────────────────────────────────
console.log("\nnormalizeLiveFrame (Participant1IsHome):");
{
  const raw = {
    FixtureId: 999, Seq: 10, Ts: 1, Action: "goal", Participant: 1, StatusId: 2,
    Participant1IsHome: false, // participant1 is the AWAY side
    Clock: { Running: true, Seconds: 100 },
    Stats: { "1": 3, "2": 1, "7": 5, "8": 2 },
  };
  const ev = normalizeLiveFrame("999", raw);
  assert("p1-away: goals swapped to away", ev.stats[2] === 3 && ev.stats[1] === 1, JSON.stringify(ev.stats));
  assert("p1-away: corners swapped", ev.stats[8] === 5 && ev.stats[7] === 2);
  assert("p1-away: participant flipped to away", ev.participant === 2);

  const evHome = normalizeLiveFrame("999", { ...raw, Participant1IsHome: true });
  assert("p1-home: stats pass through", evHome.stats[1] === 3 && evHome.stats[7] === 5);
  assert("p1-home: participant unchanged", evHome.participant === 1);
}

// ── full pipe with REAL captured frames ──────────────────────────────────────
console.log("\nfull pipe (real Mexico–Ecuador frames → ingestEvent):");
{
  // Verbatim frames from the captured TxLINE stream (Stats trimmed to period 0).
  const sse =
    'id: 1782871617326:0\ndata: {"FixtureId":18179759,"Seq":88,"Ts":1782871617326,"Action":"high_danger_possession","Participant":1,"StatusId":2,"Participant1IsHome":true,"Clock":{"Running":true,"Seconds":369},"Stats":{"1":0,"2":0,"3":0,"4":0,"5":0,"6":0,"7":0,"8":0}}\n\n' +
    'id: 1782871619402:0\ndata: {"FixtureId":18179759,"Seq":89,"Ts":1782871619402,"Action":"shot","Participant":1,"StatusId":2,"Participant1IsHome":true,"Clock":{"Running":true,"Seconds":371},"Stats":{"1":0,"2":0,"3":0,"4":0,"5":0,"6":0,"7":0,"8":0}}\n\n';

  const store = getStore();
  const FID = "18179759";
  // Inject the fixture the way loadLive would.
  store.fixtures.set(FID, {
    fixtureId: FID, competitionId: 72, competition: "World Cup",
    homeTeamId: 1, homeTeam: "Mexico", awayTeamId: 2, awayTeam: "Ecuador",
    kickoffTime: Math.floor(Date.now() / 1000) - 600, status: "live",
    txlineSource: "live", minute: 6, gameState: 2, gameStateLabel: gameStateLabel(2),
    score: { home: 0, away: 0 }, corners: { home: 0, away: 0 },
    yellowCards: { home: 0, away: 0 }, redCards: { home: 0, away: 0 }, lastSeq: 0,
  });

  const parser = new SseParser();
  const frames = parser.push(sse);
  assert("both real frames parsed", frames.length === 2, `got ${frames.length}`);

  // Frame 1: dangerous attack → micro opens, tradable, buy accepted.
  store.ingestEvent(normalizeLiveFrame(FID, JSON.parse(frames[0].data!)));
  const micro = store.marketsForFixture(FID).find((m) => m.kind === "micro" && m.micro?.rule === "danger_to_shot");
  assert("micro opened from real frame", !!micro);
  assert("micro tradable while play develops", !!micro && store.isTradable(micro));
  let bought = false;
  try {
    store.buy(micro!.marketId, "StreamTester", "yes", 10);
    bought = true;
  } catch { /* noop */ }
  assert("buy accepted while open", bought);

  // Frame 2 (2 real seconds later): the shot → lock + settle YES, trading closed.
  store.ingestEvent(normalizeLiveFrame(FID, JSON.parse(frames[1].data!)));
  const settled = store.marketsForFixture(FID).find((m) => m.marketId === micro!.marketId);
  assert("micro settled YES on the real shot frame", settled?.status === "settled" && settled?.winningOutcome === "yes", `got ${settled?.status}/${settled?.winningOutcome}`);
  let rejected = false;
  try {
    store.buy(micro!.marketId, "StreamTester", "yes", 10);
  } catch {
    rejected = true;
  }
  assert("FAIRNESS: buy after the resolving frame throws", rejected);
}

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed > 0 ? 1 : 0);
