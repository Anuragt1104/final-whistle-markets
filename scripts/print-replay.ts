/* eslint-disable no-console */
// Quick util: print the seeded fixtures and their final outcomes.
import { SEED_FIXTURES } from "../lib/seed/fixtures";

for (const f of SEED_FIXTURES) {
  const last = f.timeline[f.timeline.length - 1];
  console.log(
    `${f.fixtureId}  ${f.homeTeam} ${last.score.home}-${last.score.away} ${f.awayTeam}` +
      `  | corners ${last.corners.home}+${last.corners.away}=${last.corners.home + last.corners.away}` +
      `  | cards Y ${last.yellowCards.home}/${last.yellowCards.away} R ${last.redCards.home}/${last.redCards.away}`,
  );
}
