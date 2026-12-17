import { setTimeout as wait } from "node:timers/promises";
import { z } from "zod";
import { live } from "./live";
import { tick } from "./execution";
import { confirmAbsent } from "./reconcile";

async function retry() {
  const [id, action] = z
    .tuple([z.uuid(), z.literal("--confirm-absent").optional()])
    .parse([process.argv[2], process.argv[3]]);
  if (process.argv.length > 4) throw new Error("Unexpected arguments");
  const { runtime, canRun, close } = await live("operator");
  try {
    const { store, scope } = runtime;
    if (action === "--confirm-absent") {
      await confirmAbsent(runtime, id);
      console.log(
        "Recorded operator confirmation of absence. No service was deleted.",
      );
      return;
    }
    await store.retryCleanup(id, scope);
    const until = Date.now() + 200_000;
    let last = 0;
    while (Date.now() < until) {
      if (!canRun || !(await tick(runtime, id))) await wait(750);
      const history = await store.history(id, last);
      for (const event of history) last = event.id;
      const current = history.at(-1);
      if (!current) continue;
      console.log(current.message);
      if (["destroyed", "failed", "expired"].includes(current.phase)) return;
      if (current.phase === "cleanup_failed") break;
    }
    throw new Error();
  } finally {
    await close();
  }
}
retry().catch(() => {
  console.error(
    "Cleanup unconfirmed. Verify the session ID, trial scope, and Railway permissions.",
  );
  process.exitCode = 1;
});
