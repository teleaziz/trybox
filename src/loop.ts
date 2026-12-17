import { setTimeout as wait } from "node:timers/promises";
import { tick, type Runtime } from "./execution";

export async function loop(
  rt: Runtime,
  signal: AbortSignal,
  sweepInterval = 30_000,
) {
  let sweepAt = 0;
  while (!signal.aborted) {
    try {
      const now = rt.store.clock();
      if (now >= sweepAt) {
        await rt.store.sweep(rt.scope);
        sweepAt = now + sweepInterval;
        if (signal.aborted) return;
      }
      const worked = await tick(rt);
      if (!signal.aborted) await wait(worked ? 50 : 1200);
    } catch {
      console.error("Worker iteration failed. Pending work will be reclaimed.");
      if (!signal.aborted) await wait(2000);
    }
  }
}
