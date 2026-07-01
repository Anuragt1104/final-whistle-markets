"use client";

interface TimelineEvent {
  seq: number;
  minute: number;
  label: string;
  gameState: number;
  score: { home: number; away: number };
}

export function MatchTimeline({ events }: { events: TimelineEvent[] }) {
  return (
    <div className="card p-4">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="text-sm font-semibold uppercase tracking-wide text-chalk/60">
          TxLINE event feed
        </h3>
        <span className="label">{events.length} updates</span>
      </div>
      {events.length === 0 ? (
        <p className="text-sm text-chalk/40">
          No events yet. Kick off the match (replay) to stream score updates.
        </p>
      ) : (
        <ol className="relative space-y-3 border-l border-white/10 pl-4">
          {events.map((e) => {
            const goal = /goal/i.test(e.label);
            const red = /red card/i.test(e.label);
            return (
              <li key={e.seq} className="relative">
                <span
                  className={`absolute -left-[21px] top-1 h-2.5 w-2.5 rounded-full border-2 border-pitch-800 ${
                    goal ? "bg-grass-400" : red ? "bg-red-400" : "bg-chalk/40"
                  }`}
                />
                <div className="flex items-baseline gap-2">
                  <span className="mono text-chalk/50">{e.minute}'</span>
                  <span className={`text-sm ${goal ? "font-semibold text-grass-300" : "text-chalk/80"}`}>
                    {e.label}
                  </span>
                </div>
                <div className="text-[11px] text-chalk/30">
                  seq #{e.seq} · score {e.score.home}-{e.score.away}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
