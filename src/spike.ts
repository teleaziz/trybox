import { randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { live } from "./live";
import { tick } from "./execution";
import type { Session } from "./contracts";

async function checkFlatnotes(session: Session) {
  const origin = new URL(session.url!);
  if (!/^https:\/\/[a-z0-9-]+(?:\.up)?\.railway\.app$/.test(origin.origin))
    throw new Error();
  const note = "notes/Release%20checklist";
  let token: string | undefined;
  async function request(path: string, method = "GET", data?: unknown) {
    return fetch(new URL("/api/" + path, origin), {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: "Bearer " + token } : {}),
      },
      body: JSON.stringify(data),
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    });
  }
  if (![401, 403].includes((await request(note)).status)) throw new Error();
  token = (await (await request("token", "POST", session.credentials)).json())
    .access_token;
  if (
    !token ||
    !(await (await request(note)).json()).content.includes("Launch the beta")
  )
    throw new Error();
  if (!(await request(note, "PATCH", { newContent: "Launch approved" })).ok)
    throw new Error();
  if ((await (await request(note)).json()).content !== "Launch approved")
    throw new Error();
}

async function spike() {
  if (!process.argv.includes("--one-live-flatnotes"))
    throw new Error("Explicit --one-live-flatnotes required.");
  const { runtime, close } = await live();
  const { store } = runtime;
  const owner = randomUUID(),
    start = Date.now();
  let cancelled = false;
  process.on("SIGINT", () => {
    cancelled = true;
  });
  process.on("SIGTERM", () => {
    cancelled = true;
  });
  const report = (message: string) =>
    console.log(new Date().toISOString(), Date.now() - start + "ms", message);
  try {
    const { id } = await store.launch(owner, "flatnotes", randomUUID());
    report("One Flatnotes session " + id);
    let last = 0;
    async function advance() {
      if (!(await tick(runtime, id))) await wait(750);
      for (const event of await store.history(id, last)) {
        report(event.message);
        last = event.id;
      }
      return store.view(await store.get(owner, id), true);
    }
    let trial: Session | undefined;
    try {
      while (!cancelled && Date.now() - start < 185000) {
        trial = await advance();
        if (trial.phase === "ready") {
          const { state } = await store.get(owner, id);
          const count = await runtime.provider.deploymentCount({
            ...runtime.scope,
            name: state.name,
            serviceId: state.serviceId!,
          });
          report(
            "Deployment count " +
              count +
              ". Explicit trigger attempted " +
              !!state.triggerAttempted +
              ".",
          );
          await checkFlatnotes(trial);
          report("Login, anonymous denial, seeded note and edit verified.");
          return;
        }
        if (trial.error || trial.cleanupError) break;
      }
      throw new Error();
    } finally {
      await store.destroy(owner, id);
      const until = Date.now() + 200000;
      let confirmed = false;
      while (Date.now() < until) {
        const result = await advance();
        if (result.phase === "cleanup_failed") break;
        if (["failed", "destroyed", "expired"].includes(result.phase)) {
          confirmed = true;
          break;
        }
      }
      if (!confirmed) {
        report(
          "Cleanup unresolved. Inspect this session in Postgres and Railway.",
        );
        throw new Error();
      }
      if (trial?.url) {
        const former = await fetch(trial.url, {
          redirect: "manual",
          signal: AbortSignal.timeout(5000),
        }).catch(() => null);
        report("Former route HTTP status " + (former?.status ?? "unreachable"));
        await former?.body?.cancel();
      }
    }
  } finally {
    await close();
  }
}
spike().catch(() => {
  console.error(
    "Spike did not pass. Check --one-live-flatnotes, worker configuration and session history. Verify cleanup before retrying.",
  );
  process.exitCode = 1;
});
