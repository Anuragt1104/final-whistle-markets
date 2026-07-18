import { createHash } from "node:crypto";
import type { Fixture } from "./types";
import type { NewsSignal } from "./marketCurator";

const FEEDS = [
  { source: "BBC Sport", url: "https://feeds.bbci.co.uk/sport/football/rss.xml" },
  { source: "The Guardian", url: "https://www.theguardian.com/football/rss" },
];

function clean(value: string) {
  return value.replace(/<!\[CDATA\[|\]\]>/g, "").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim();
}

function tagsFor(title: string) {
  const lower = title.toLowerCase();
  return ["injury", "suspended", "lineup", "fit", "return", "doubt", "extra time", "penalties"].filter((tag) => lower.includes(tag));
}

function direction(tags: string[]) {
  if (tags.some((tag) => ["injury", "suspended", "doubt"].includes(tag))) return -1;
  if (tags.some((tag) => ["fit", "return"].includes(tag))) return 1;
  return 0;
}

export class NewsMonitor {
  private signals: NewsSignal[] = [];
  private timer: NodeJS.Timeout | null = null;
  private lastSuccessAt = 0;
  private lastError: string | null = null;
  private fixtureProvider: (() => Fixture[]) | null = null;

  start(fixtureProvider: () => Fixture[]) {
    this.fixtureProvider = fixtureProvider;
    if (this.timer) return;
    void this.poll();
    this.timer = setInterval(() => void this.poll(), 60_000);
    this.timer.unref?.();
  }

  async poll() {
    const fixtures = this.fixtureProvider?.() ?? [];
    const next: NewsSignal[] = [];
    try {
      const results = await Promise.allSettled(FEEDS.map(async (feed) => {
        const response = await fetch(feed.url, { signal: AbortSignal.timeout(4_000), cache: "no-store" });
        if (!response.ok) throw new Error(`${feed.source} ${response.status}`);
        const xml = await response.text();
        for (const item of xml.match(/<item\b[\s\S]*?<\/item>/gi) ?? []) {
          const title = clean(item.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? "");
          const url = clean(item.match(/<link>([\s\S]*?)<\/link>/i)?.[1] ?? "");
          const published = clean(item.match(/<pubDate>([\s\S]*?)<\/pubDate>/i)?.[1] ?? "");
          if (!title || !/^https?:\/\//.test(url)) continue;
          const teams = [...new Set(fixtures.flatMap((fixture) => [fixture.homeTeam, fixture.awayTeam]))]
            .filter((team) => title.toLowerCase().includes(team.toLowerCase()));
          if (!teams.length) continue;
          const tags = tagsFor(title);
          next.push({
            id: createHash("sha256").update(`${feed.source}|${url}|${title}`).digest("hex").slice(0, 24),
            source: feed.source,
            title,
            url,
            publishedAt: Number.isFinite(Date.parse(published)) ? Date.parse(published) : Date.now(),
            teams,
            tags,
            score: direction(tags),
          });
        }
      }));
      const failures = results.filter((result) => result.status === "rejected");
      if (failures.length === results.length) throw failures[0].reason;
      this.signals = [...new Map(next.map((signal) => [signal.id, signal])).values()]
        .sort((a, b) => b.publishedAt - a.publishedAt)
        .slice(0, 100);
      this.lastSuccessAt = Date.now();
      this.lastError = failures.length
        ? `${failures.length}/${results.length} news feeds unavailable`
        : null;
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : "news unavailable";
    }
  }

  signalsForFixture(fixture: Fixture) {
    return this.signals.filter((signal) => signal.teams.includes(fixture.homeTeam) || signal.teams.includes(fixture.awayTeam));
  }

  health() {
    return { configured: true, ready: this.lastSuccessAt > 0, lastSuccessAt: this.lastSuccessAt || null, error: this.lastError, signals: this.signals.length };
  }
}

declare global {
  // eslint-disable-next-line no-var
  var __FWM_NEWS_MONITOR__: NewsMonitor | undefined;
}

export function getNewsMonitor() {
  if (!globalThis.__FWM_NEWS_MONITOR__) globalThis.__FWM_NEWS_MONITOR__ = new NewsMonitor();
  return globalThis.__FWM_NEWS_MONITOR__;
}
