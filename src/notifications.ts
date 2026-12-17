import { setTimeout as delay } from "node:timers/promises";
import pg from "pg";

// Notifications only indicate that persisted history may have changed.
export class SessionNotifications {
  private readonly watchers = new Map<string, Set<() => void>>();

  subscribe(id: string, wake: () => void) {
    const group = this.watchers.get(id) ?? new Set<() => void>();
    this.watchers.set(id, group);
    group.add(wake);
    return () => {
      group.delete(wake);
      if (!group.size) this.watchers.delete(id);
    };
  }

  notify(id: string) {
    this.watchers.get(id)?.forEach((wake) => wake());
  }

  catchUp() {
    for (const id of this.watchers.keys()) this.notify(id);
  }
}

// LISTEN is session-scoped. Keep one dedicated connection per web process
// independent of the query pool, including when reconnecting.
export async function listenForEvents(
  connectionString: string,
  notifications: SessionNotifications,
  signal: AbortSignal,
) {
  let retry = 1000;
  while (!signal.aborted) {
    const client = new pg.Client({
      connectionString,
      application_name: "trybox-events",
      connectionTimeoutMillis: 5000,
      query_timeout: 5000,
      keepAlive: true,
      keepAliveInitialDelayMillis: 10_000,
    });
    let stop!: () => void;
    const disconnected = new Promise<void>((resolve) => {
      stop = resolve;
    });
    client.on("error", stop);
    client.once("end", stop);
    signal.addEventListener("abort", stop, { once: true });
    client.on("notification", ({ channel, payload }) => {
      if (channel === "trybox_events" && payload) notifications.notify(payload);
    });
    try {
      await client.connect();
      await client.query("LISTEN trybox_events");
      // Anything committed while offline is now visible to history reads.
      notifications.catchUp();
      retry = 1000;
      await disconnected;
    } catch {
      // Connection and LISTEN failures use the same reconnect path.
    } finally {
      signal.removeEventListener("abort", stop);
      await client.end().catch(() => {});
    }
    if (signal.aborted) break;
    console.warn("Session event listener disconnected. Retrying.");
    await delay(retry, undefined, { signal }).catch(() => {});
    retry = Math.min(30_000, retry * 2);
  }
}
