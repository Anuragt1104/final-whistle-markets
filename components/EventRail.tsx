import clsx from "clsx";

export interface TimelineEvent {
  seq: number;
  minute: number | null;
  label: string;
  action?: string;
  participant?: number;
  score: { home: number; away: number };
}

export function EventRail({ events }: { events: TimelineEvent[] }) {
  return (
    <aside className="event-rail" aria-label="Chronological match events">
      <div className="rail-heading">
        <span>EVENT STREAM</span>
        <small>{events.length} OBSERVED</small>
      </div>
      <div className="event-list">
        {events.length === 0 && (
          <div className="event-empty">Waiting for the first observed TxLINE sequence.</div>
        )}
        {events.map((event) => (
          <div
            className={clsx("rail-event", event.action && `rail-${event.action}`)}
            key={event.seq}
          >
            <time>{event.minute === null ? "FT" : `${event.minute}'`}</time>
            <span className="rail-pin" />
            <div>
              <strong>{event.label}</strong>
              <small>
                SEQ {event.seq} · {event.score.home}—{event.score.away}
              </small>
            </div>
          </div>
        ))}
      </div>
    </aside>
  );
}
