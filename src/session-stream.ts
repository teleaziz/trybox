import type { Context } from "hono";
import { streamSSE } from "hono/streaming";
import type { SessionNotifications } from "./notifications";
import type { Store } from "./store";

export function streamSession(
  c: Context,
  store: Store,
  notifications: SessionNotifications,
  id: string,
) {
  let last = Number(c.req.header("last-event-id") ?? c.req.query("after")) || 0;
  if (!Number.isSafeInteger(last) || last < 0 || last > 2147483647) last = 0;
  c.header("X-Accel-Buffering", "no");
  return streamSSE(c, async (stream) => {
    // Subscribe before replay. A commit during a read or a slow write
    // schedules another pass, and a burst only needs one pending wakeup.
    let dirty = true;
    let resume: (() => void) | undefined;
    const wake = () => {
      dirty = true;
      resume?.();
    };
    const unsubscribe = notifications.subscribe(id, wake);
    stream.onAbort(wake);
    // Reauthorize on reconnect and keep idle proxies from closing the stream.
    const end = Date.now() + 60_000;
    try {
      await stream.write(": connected\n\n");
      while (!stream.aborted && Date.now() < end) {
        if (dirty) {
          dirty = false;
          for (const event of await store.history(id, last)) {
            if (stream.aborted) return;
            await stream.writeSSE({
              data: JSON.stringify(event),
              id: String(event.id),
            });
            last = event.id;
          }
          continue;
        }
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, Math.min(10_000, end - Date.now()));
          resume = () => {
            clearTimeout(timer);
            resolve();
          };
        });
        resume = undefined;
        if (!dirty) await stream.write(": keepalive\n\n");
      }
    } catch {
      // Close without sending database error details. EventSource resumes
      // at the last delivered ID on its next authorized request.
      console.warn("Session event stream interrupted.");
    } finally {
      unsubscribe();
    }
  });
}
