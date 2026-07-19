/* eslint-disable no-console */
import { ScopedEventHub } from "../lib/liveEvents";

let passed = 0;
let failed = 0;
function assert(name: string, condition: boolean) {
  if (condition) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.error(`  ✗ ${name}`); }
}

async function main() {
  console.log("\nScoped event delivery:");
  const hub = new ScopedEventHub(16, 25);
  const received: any[] = [];
  hub.subscribe("live", (event) => received.push(event));
  hub.publish("live", { topic: "scoreboard", fixtureId: "f1", seq: 1, material: false });
  hub.publish("live", { topic: "scoreboard", fixtureId: "f1", seq: 2, material: false });
  hub.publish("live", { topic: "scoreboard", fixtureId: "f1", seq: 3, material: false });
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert("low-value frames coalesce", received.length === 1 && received[0].seq === 3);
  hub.publish("live", { topic: "market", fixtureId: "f1", seq: 4, marketId: "m1", material: true });
  assert("material event publishes immediately", received.length === 2 && received[1].seq === 4);
  assert("event envelope is sequenced", received[1].eventId > received[0].eventId && received[1].runtimeId === "live");
  const replay = hub.since("live", received[0].eventId);
  assert("Last-Event-ID backfill is scoped", replay.length === 1 && replay[0].marketId === "m1");
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
main();
