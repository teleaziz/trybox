import type { SessionEvent } from "../../../src/contracts";

export function Activity({ events }: { events: SessionEvent[] }) {
  return (
    <section className="surface panel">
      <h2>Session activity</h2>
      <ol className="events mt-[22px] grid max-h-[460px] overflow-auto text-[14px]">
        {events.map((event) => (
          <li key={event.id}>
            <time dateTime={event.at}>
              {new Date(event.at).toLocaleTimeString()}
            </time>
            <span>{event.message}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}
