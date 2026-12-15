import { setTimeout as wait } from "node:timers/promises";
import { tick, type Runtime } from "./execution";
export async function loop(
  rt: Runtime,
  signal: AbortSignal,
  sweepInterval = 30_000,
) {
  let sweepAt = 0;
  async function run() {
    while (!signal.aborted) {
      try {
        const now = rt.store.clock();
        if (now >= sweepAt) {
          sweepAt = now + sweepInterval;
          await rt.store.sweep(rt.scope);
        }
        const worked = await tick(rt);
        await wait(worked ? 50 : 1200);
      } catch {
        console.error(
          "Worker iteration failed. Pending work will be reclaimed.",
        );
        await wait(2000);
      }
    }
  }
  await Promise.all([run(), run()]);
}
