import type { FixtureDTO } from "./dto";

const ORDER = { live: 0, upcoming: 1, finished: 2 } as const;

export function orderFixtures(fixtures: FixtureDTO[]) {
  return fixtures.slice().sort((a, b) => ORDER[a.category] - ORDER[b.category] || a.kickoffTime - b.kickoffTime);
}

/** Ignore stale "open" records whose scheduled kickoff has already passed. */
export function isCurrentChannelFixture(fixture: FixtureDTO, now = Math.floor(Date.now() / 1000)) {
  return fixture.category === "live"
    || fixture.category === "finished"
    || fixture.kickoffTime >= now - 5 * 60;
}

export function selectFeaturedFixture(fixtures: FixtureDTO[], now = Math.floor(Date.now() / 1000)) {
  const ordered = orderFixtures(fixtures);
  return ordered.find((fixture) => fixture.category === "live")
    ?? ordered.find((fixture) => fixture.category === "upcoming" && isCurrentChannelFixture(fixture, now))
    ?? ordered.find((fixture) => fixture.category === "finished")
    ?? ordered[0];
}
