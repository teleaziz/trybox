import { randomBytes, randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { vault } from "../src/crypto";
import { jobs, quarantine, receipts } from "../src/db";
import { FakeProvider } from "./fake";
import { testDatabase } from "./database";
import { execute, tick } from "../src/execution";
import { ProviderError, RequestNotSent, type Provider } from "../src/provider";
import { confirmAbsent, reconcile } from "../src/reconcile";
import { Store } from "../src/store";
import { RailwayProvider } from "../src/railway/index";
import * as decisions from "../src/lifecycle/provision";

let database: Awaited<ReturnType<typeof testDatabase>>;
let now: number, store: Store, provider: FakeProvider;
const scope = { projectId: "demo", environmentId: "trials" };
const images = { flatnotes: "fake" };
const runtime = () => ({ store, provider, scope, images });
const launch = () => store.launch("user", "flatnotes", randomUUID());
const read = (id: string) => store.get("user", id);
const state = async (id: string) => (await read(id)).state;
const run = () => tick(runtime());
const restart = () => {
  store = new Store(database.db, store.vault, () => now);
};
async function drain() {
  for (let i = 0; i < 20; i++) {
    const [job] = await database.db.select().from(jobs);
    if (!job) return;
    now = Math.max(now, job.due, job.until);
    await run();
  }
  throw Error("Unexpected retry loop");
}
async function ready() {
  const { id } = await launch();
  await drain();
  expect((await state(id)).phase).toBe("ready");
  return id;
}
async function crashBeforeCreate() {
  const { id } = await launch();
  await run();
  const claim = (await store.claim(scope, images))!;
  expect(claim.job.step).toBe("create");
  now += 180001;
  restart();
  await store.sweep(scope);
  await run();
  now += 180001;
  await run();
  expect(await state(id)).toMatchObject({
    phase: "cleanup_failed",
    outcome: "failed",
  });
  return claim;
}
beforeAll(async () => {
  database = await testDatabase();
});
afterAll(() => database.close());
beforeEach(async () => {
  await database.db.execute(sql`truncate sessions,quarantine cascade`);
  now = 1_000_000;
  store = new Store(database.db, vault(randomBytes(32)), () => now);
  provider = new FakeProvider();
});

it("starts the first cleanup window on claim after a long outage", async () => {
  const id = await ready();
  await store.destroy("user", id);
  now += 3_600_000;
  restart();
  await store.sweep(scope);
  expect(
    await store.claim({ ...scope, projectId: "other" }, images),
  ).toBeUndefined();
  await drain();
  expect((await state(id)).phase).toBe("destroyed");
  expect(provider.calls.filter((x) => x === "destroy")).toHaveLength(1);
  expect(provider.services.size).toBe(0);
});

it("recovers a timed-out in-flight cleanup once due, even across restarts", async () => {
  const id = await ready();
  await store.destroy("user", id);
  await run();
  await store.claim(scope, images);
  now += 180001;
  restart();
  await run();
  expect(await state(id)).toMatchObject({
    phase: "cleanup_failed",
    cleanupRetryAt: now + 300000,
  });
  now += 299999;
  await store.sweep(scope);
  expect(await run()).toBe(false);
  now++;
  await store.sweep({ ...scope, environmentId: "other" });
  expect(await run()).toBe(false);
  await Promise.all([store.sweep(scope), store.sweep(scope)]);
  expect(await database.db.select().from(jobs)).toMatchObject([
    { step: "locate" },
  ]);
  restart();
  await drain();
  expect(await state(id)).toMatchObject({
    phase: "destroyed",
    cleanupRecoveries: 1,
  });
  expect(provider.services.size).toBe(0);
});

it("bounds automatic timeout recovery and keeps unresolved work visible", async () => {
  const id = await ready();
  await store.destroy("user", id);
  provider.hooks.destroy = async () => {
    throw new ProviderError("retry");
  };
  for (const delay of [300000, 600000, undefined]) {
    await run();
    await run();
    now += 180001;
    await run();
    const s = await state(id);
    expect(s.phase).toBe("cleanup_failed");
    expect(s.cleanupRetryAt).toBe(delay ? now + delay : undefined);
    now += delay ?? 3_600_000;
    restart();
    await store.sweep(scope);
  }
  expect((await reconcile(runtime())).needsReview).toBe(1);
  expect(await run()).toBe(false);
  expect(provider.calls.filter((c) => c === "destroy")).toHaveLength(3);
  expect((await state(id)).cleanupRecoveries).toBe(2);
});

it.each(["denied", "conflict"] as const)(
  "does not auto-retry %s even when the deadline passes",
  async (kind) => {
    const id = await ready();
    await store.destroy("user", id);
    await run();
    now += 179999;
    provider.hooks.destroy = async () => {
      now += 2;
      throw new ProviderError(kind);
    };
    await run();
    now += 3600000;
    await store.sweep(scope);
    await reconcile(runtime());
    expect((await state(id)).phase).toBe("cleanup_failed");
    expect(await run()).toBe(false);
    expect(provider.services.size).toBe(1);
  },
);

it("retries a locally blocked create only when it was never dispatched", async () => {
  const { id } = await launch();
  await run();
  const create = vi
    .spyOn(provider, "create")
    .mockRejectedValueOnce(new RequestNotSent());
  await run();
  expect((await state(id)).createAttempted).toBeFalsy();
  restart();
  await drain();
  expect((await state(id)).phase).toBe("ready");
  expect(create).toHaveBeenCalledTimes(2);
  expect(provider.calls.filter((x) => x === "create")).toHaveLength(1);
});

it("a blocked lookup cannot clear the original create intent", async () => {
  const { id } = await launch();
  provider.hooks.create = async () => {
    throw new ProviderError("retry");
  };
  await run();
  await run();
  vi.spyOn(provider, "find").mockRejectedValueOnce(new RequestNotSent());
  now += 2500;
  await run();
  expect((await state(id)).createAttempted).toBe(true);
  await drain();
  expect((await state(id)).phase).toBe("ready");
  expect(provider.calls.filter((x) => x === "create")).toHaveLength(1);
});

it("releases ambiguous capacity only on a scoped, audited operator confirmation", async () => {
  const claim = await crashBeforeCreate();
  const id = claim.row.id;
  await launch();
  await expect(launch()).rejects.toMatchObject({ status: 429 });
  await expect(
    confirmAbsent(
      { ...runtime(), scope: { ...scope, environmentId: "other" } },
      id,
    ),
  ).rejects.toMatchObject({ status: 409 });
  provider.hooks.inventory = async () => {
    throw new ProviderError("denied");
  };
  await expect(confirmAbsent(runtime(), id)).rejects.toMatchObject({
    kind: "denied",
  });
  delete provider.hooks.inventory;
  provider.services.set("unknown", "unknown-id");
  await expect(confirmAbsent(runtime(), id)).rejects.toMatchObject({
    status: 409,
  });
  provider.services.clear();
  provider.services.set(claim.row.state.name, "late");
  await expect(confirmAbsent(runtime(), id)).rejects.toMatchObject({
    status: 409,
  });
  provider.services.clear();
  await confirmAbsent(runtime(), id);
  expect(await state(id)).toMatchObject({
    phase: "failed",
    error: "Launch timed out.",
    confirmedAbsentAt: now,
  });
  expect((await store.history(id)).at(-1)?.message).toMatch(
    /Operator confirmed/,
  );
  await expect(confirmAbsent(runtime(), id)).rejects.toMatchObject({
    status: 409,
  });
  await launch();
  expect(provider.calls).not.toContain("destroy");
});

it("checks late receipts under lock and lets an operator recover a receipt-only ID", async () => {
  const claim = await crashBeforeCreate();
  const id = claim.row.id;
  const original = provider.inventory.bind(provider);
  provider.inventory = async () => {
    const snapshot = await original();
    provider.services.set(claim.row.state.name, "late");
    await store.commit(claim, {
      kind: "next",
      step: "limits",
      patch: { serviceId: "late" },
    });
    return snapshot;
  };
  await expect(confirmAbsent(runtime(), id)).rejects.toMatchObject({
    status: 409,
  });
  expect(await database.db.select().from(receipts)).toHaveLength(1);
  await store.retryCleanup(id, scope);
  await drain();
  expect((await state(id)).phase).toBe("failed");
  expect(provider.services.size).toBe(0);
});

it("rejects stale operator confirmation if another worker has reclaimed cleanup", async () => {
  const { row } = await crashBeforeCreate();
  provider.hooks.inventory = async () => {
    await store.retryCleanup(row.id, scope);
  };
  await expect(confirmAbsent(runtime(), row.id)).rejects.toMatchObject({
    status: 409,
  });
  expect((await state(row.id)).phase).toBe("destroying");
});

it("recovers late evidence arriving after operator confirmation", async () => {
  const claim = await crashBeforeCreate();
  const id = claim.row.id;
  await confirmAbsent(runtime(), id);
  provider.services.set(claim.row.state.name, "late");
  await store.commit(claim, {
    kind: "next",
    step: "limits",
    patch: { serviceId: "late" },
  });
  expect((await state(id)).phase).toBe("destroying");
  await drain();
  expect((await state(id)).phase).toBe("failed");
  expect(provider.services.size).toBe(0);
});

it.each(["missing", "crashed", "unreachable"])(
  "hides a %s trial until deployment and HTTPS recover without extending expiry",
  async (reason) => {
    const id = await ready();
    const s = await state(id);
    if (reason === "missing") provider.services.clear();
    if (reason === "crashed")
      vi.spyOn<Provider, "status">(provider, "status").mockResolvedValueOnce(
        "failed",
      );
    if (reason === "unreachable")
      vi.spyOn(provider, "probe").mockResolvedValueOnce(false);
    now += 300000;
    await reconcile(runtime());
    expect(store.view(await read(id), true)).toMatchObject({
      phase: "unavailable",
      url: null,
      credentials: null,
    });
    provider.services.set(s.name, s.serviceId!);
    vi.spyOn(provider, "probe").mockResolvedValueOnce(false);
    await reconcile(runtime());
    expect((await state(id)).phase).toBe("unavailable");
    await reconcile(runtime());
    expect(await state(id)).toMatchObject({
      phase: "ready",
      expiresAt: s.expiresAt,
      readyAt: s.readyAt,
    });
    expect(store.view(await read(id), true).credentials).toBeTruthy();
    expect(provider.calls).not.toContain("destroy");
  },
);

it("expires an unavailable trial with the browser closed", async () => {
  const id = await ready();
  provider.services.clear();
  await reconcile(runtime());
  now += 1800000;
  await store.sweep(scope);
  await drain();
  expect((await state(id)).phase).toBe("expired");
});

it("skips failed management reads and never commits stale health over a stop", async () => {
  const id = await ready();
  provider.hooks.inventory = async () => {
    throw new ProviderError("denied");
  };
  await expect(reconcile(runtime())).rejects.toMatchObject({ kind: "denied" });
  delete provider.hooks.inventory;
  provider.hooks.status = async () => {
    throw new ProviderError("retry");
  };
  expect((await reconcile(runtime())).errors).toBe(1);
  expect((await state(id)).phase).toBe("ready");
  delete provider.hooks.status;
  provider.probe = async () => {
    await store.destroy("user", id);
    return false;
  };
  await reconcile(runtime());
  expect((await state(id)).phase).toBe("destroying");
});

it("quarantines mismatches and rechecks only a previously owned exact match", async () => {
  const id = await ready();
  const { name, serviceId } = await state(id);
  await store.destroy("user", id);
  await drain();
  provider.services.set(name, "foreign");
  provider.services.set("renamed", serviceId!);
  expect((await reconcile(runtime())).unmatched).toBe(2);
  expect(await database.db.select().from(quarantine)).toHaveLength(2);
  expect(await run()).toBe(false);
  provider.services.clear();
  provider.services.set(name, serviceId!);
  expect((await reconcile(runtime())).reopened).toBe(1);
  expect((await reconcile(runtime())).reopened).toBe(0);
  expect(provider.services.size).toBe(1);
  await drain();
  expect((await state(id)).phase).toBe("destroyed");
  expect(provider.services.size).toBe(0);
});

it("finishes without an ambiguous create when local cooldown outlasts launch", async () => {
  const { id } = await launch();
  await run();
  now += 179999;
  vi.spyOn(provider, "create").mockImplementationOnce(async () => {
    now += 2;
    throw new RequestNotSent();
  });
  await run();
  await drain();
  expect((await state(id)).phase).toBe("failed");
  expect((await state(id)).createAttempted).toBeFalsy();
  expect(provider.calls).toEqual(["imageAccessible", "find"]);
});

it("retries an explicit deployment blocked before dispatch", async () => {
  const { id } = await launch();
  const deploy = vi
    .spyOn<Provider, "deployment">(provider, "deployment")
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce(null)
    .mockRejectedValueOnce(new RequestNotSent())
    .mockResolvedValueOnce("deployed");
  await drain();
  expect(deploy.mock.calls.map(([, trigger]) => trigger)).toEqual([
    false,
    false,
    false,
    true,
    true,
  ]);
  expect((await state(id)).phase).toBe("ready");
});

it("retains an absent receipt-only ID and bounds cleanup after reappearance", async () => {
  const claim = await crashBeforeCreate();
  const id = claim.row.id;
  await store.commit(claim, {
    kind: "next",
    step: "limits",
    patch: { serviceId: "late" },
  });
  await store.retryCleanup(id, scope);
  await drain();
  expect(await state(id)).toMatchObject({ serviceId: "late", phase: "failed" });
  for (let i = 0; i < 3; i++) {
    provider.services.set(claim.row.state.name, "late");
    await reconcile(runtime());
    await drain();
  }
  expect(provider.calls.filter((c) => c === "destroy")).toHaveLength(2);
  expect((await state(id)).phase).toBe("cleanup_failed");
  expect((await reconcile(runtime())).needsReview).toBe(1);
});

it.each(["conflict", "invalid", "denied", "retry"] as const)(
  "never adopts a service that took the name between lookup and create (%s)",
  async (kind) => {
    const { id } = await launch();
    await run();
    const { name } = await state(id);
    provider.services.set(name, "unrelated");
    if (kind !== "conflict")
      vi.spyOn(provider, "create").mockRejectedValueOnce(
        new ProviderError(kind),
      );
    await drain();
    expect((await state(id)).phase).toBe("cleanup_failed");
    expect((await state(id)).serviceId).toBeUndefined();
    expect(provider.calls).not.toContain("limits");
    expect(provider.calls).not.toContain("destroy");
    expect(provider.services.get(name)).toBe("unrelated");
    expect(await reconcile(runtime())).toMatchObject({
      unmatched: 1,
      needsReview: 1,
    });
    await store.retryCleanup(id, scope);
    await drain();
    expect(provider.calls).not.toContain("destroy");
  },
);

it("requires the creation marker to clean up a cancelled write with a lost response", async () => {
  const { id } = await launch();
  provider.hooks.create = async () => {
    await store.destroy("user", id);
    throw new ProviderError("retry");
  };
  await drain();
  expect(provider.calls).toContain("matchesCreation");
  expect(provider.services.size).toBe(0);
  expect((await state(id)).phase).toBe("destroyed");
});

it("preserves a local refusal that races with cancellation on the same lease", async () => {
  const { id } = await launch();
  vi.spyOn(provider, "create").mockImplementationOnce(async () => {
    await store.destroy("user", id);
    throw new RequestNotSent();
  });
  await drain();
  expect((await state(id)).phase).toBe("destroyed");
  expect((await state(id)).createAttempted).toBeFalsy();
  expect(provider.calls).toEqual(["imageAccessible", "find"]);
});

it("will not clear create intent from a different lease", async () => {
  const { id } = await launch();
  await run();
  const claim = (await store.claim(scope, images))!;
  await store.destroy("user", id);
  now += 60001;
  await store.claim(scope, images);
  await store.commit(claim, { kind: "retry", delay: 200, unsent: true });
  expect((await state(id)).createAttempted).toBe(true);
});

it("checks the late ID on provisioning replay even when the name has been reused", async () => {
  const { id } = await launch();
  await run();
  const claim = (await store.claim(scope, images))!;
  const { name } = claim.row.state;
  const result = await execute({ ...runtime(), ...claim });
  now += 60001;
  await store.commit(claim, result);
  provider.services.set("renamed", provider.services.get(name)!);
  provider.services.set(name, "replacement");
  await drain();
  expect((await state(id)).phase).toBe("cleanup_failed");
  expect(provider.calls).not.toContain("matchesCreation");
  expect(provider.calls).not.toContain("limits");
  expect(provider.calls).not.toContain("destroy");
  expect(provider.services.size).toBe(2);
});

it.each([
  "during lookup",
  "queued removal",
  "leased removal",
  "after cleanup",
  "while ready",
])("invalidates conflicting service evidence %s", async (when) => {
  const { id } = await launch();
  await run();
  const claim = (await store.claim(scope, images))!;
  // Simulate a second candidate that would otherwise pass marker recovery.
  const { name, creationMarker } = claim.row.state;
  await provider.create({ ...scope, name }, creationMarker!);
  now += 60001;
  const late = () =>
    store.commit(claim, {
      kind: "next",
      step: "limits",
      patch: { serviceId: "other-id" },
    });
  if (when === "while ready") {
    await drain();
    expect((await state(id)).phase).toBe("ready");
    await late();
    expect(store.view(await read(id), true).credentials).toBeNull();
  } else {
    await store.destroy("user", id);
    if (when === "during lookup") {
      provider.hooks.matchesCreation = async () => {
        await late();
      };
      await run();
    } else {
      await run();
      expect((await database.db.select().from(jobs))[0].step).toBe("remove");
      if (when === "after cleanup") {
        provider.services.clear();
        await drain();
        expect((await state(id)).phase).toBe("destroyed");
        provider.calls.length = 0;
      }
      if (when === "leased removal") {
        const remove = (await store.claim(scope, images))!;
        await late();
        const decision = await execute({ ...runtime(), ...remove });
        await store.commit(remove, decision);
      } else await late();
    }
  }
  await drain();
  expect(await store.late(id)).toContainEqual({ serviceId: "other-id" });
  expect((await state(id)).phase).toBe("cleanup_failed");
  expect(provider.calls).not.toContain("destroy");
  expect((await reconcile(runtime())).needsReview).toBe(1);
});

it("reports active trials in another scope without acting on them", async () => {
  const id = await ready();
  now += 1800001;
  const other = { ...scope, environmentId: "next" };
  await store.sweep(other);
  const foreign = { ...runtime(), scope: other, provider: new FakeProvider() };
  expect((await reconcile(foreign)).outsideScope).toBe(1);
  expect(foreign.provider.calls).toEqual(["inventory"]);
  expect((await state(id)).phase).toBe("ready");
  await store.sweep(scope);
  await drain();
  expect((await reconcile(foreign)).outsideScope).toBe(0);
});

it("cleans up a partially created trial if a catalog update changes its pin", async () => {
  const { id } = await launch();
  await run(); // Resolve the original pin.
  await run(); // Create the service.
  expect(provider.services.size).toBe(1);
  restart();
  const updated = { ...runtime(), images: { flatnotes: "new-image" } };
  for (let i = 0; i < 10; i++) {
    if (!(await tick(updated))) break;
  }
  expect(await state(id)).toMatchObject({
    phase: "failed",
    error: "Template has changed. Launch a fresh trial.",
  });
  expect(provider.calls).not.toContain("attach");
  expect(provider.services.size).toBe(0);
});

it("keeps cleanup available when a template is missing its pin", async () => {
  const id = await ready();
  await store.destroy("user", id);
  const next = await launch();
  const missing = { ...runtime(), images: {} };
  for (let i = 0; i < 5; i++) await tick(missing);
  expect((await state(id)).phase).toBe("destroyed");
  expect(await state(next.id)).toMatchObject({
    phase: "failed",
    error: "Template is unavailable.",
  });
  expect(provider.services.size).toBe(0);
  expect(provider.calls.filter((c) => c === "create")).toHaveLength(1);
});

it("starts a fresh provisioning window once a launch slot actually opens", async () => {
  const a = await launch(),
    b = await launch(),
    queued = await store.launch("other", "flatnotes", randomUUID());
  await tick(runtime(), a.id);
  await tick(runtime(), b.id);
  expect(await tick(runtime(), queued.id)).toBe(false);
  now += 180001;
  await store.sweep(scope);
  const readQueued = async () => (await store.get("other", queued.id)).state;
  expect((await readQueued()).phase).toBe("queued");
  await tick(runtime(), queued.id);
  const deadline = now + 180000;
  expect((await readQueued()).deadline).toBe(deadline);
  now += 5000;
  restart();
  await tick(runtime(), queued.id);
  expect((await readQueued()).deadline).toBe(deadline);
  expect((await readQueued()).serviceId).toBeTruthy();
});

it.each(["claim", "sweep"])(
  "bounds queue wait independently on %s",
  async (path) => {
    const { id } = await launch();
    now += 600000;
    if (path === "sweep") await store.sweep(scope);
    else await run();
    await drain();
    expect(await state(id)).toMatchObject({
      phase: "failed",
      error: "Launch queue timed out.",
    });
    expect(provider.calls).toHaveLength(0);
  },
);

it("can recover cleanup after a lost lease even with no create intent", async () => {
  const { id } = await launch();
  await store.destroy("user", id);
  await store.claim(scope, images);
  now += 180001;
  await run();
  expect((await state(id)).phase).toBe("cleanup_failed");
  await store.retryCleanup(id, scope);
  await drain();
  expect((await state(id)).phase).toBe("destroyed");
  expect(provider.calls).toHaveLength(0);
});

it("never sends a deletion after Railway rejects a create for an occupied name", async () => {
  const {
    id,
    state: { name },
  } = await launch();
  const railway = new RailwayProvider({
    ...scope,
    tokenType: "project",
    token: randomUUID(),
  });
  vi.spyOn(railway, "imageAccessible").mockResolvedValue(true);
  const inventory = (present: boolean) =>
    Response.json({
      data: {
        projectToken: scope,
        project: {
          id: scope.projectId,
          environments: { edges: [{ node: { id: scope.environmentId } }] },
          services: {
            pageInfo: { hasNextPage: false },
            edges: present
              ? [{ node: { id: "other", name, projectId: scope.projectId } }]
              : [],
          },
        },
      },
    });
  const network = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(inventory(false))
    .mockResolvedValueOnce(
      Response.json({ errors: [{ message: "Service name already in use" }] }),
    )
    .mockResolvedValueOnce(inventory(true));
  vi.stubGlobal("fetch", network);
  try {
    for (let i = 0; i < 5; i++) await tick({ ...runtime(), provider: railway });
    expect((await state(id)).phase).toBe("cleanup_failed");
    expect(
      network.mock.calls.map(
        ([, request]) => JSON.parse(String(request?.body)).query.split("(")[0],
      ),
    ).toEqual(["query Inventory", "mutation Create", "query Inventory"]);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("preserves the returned service ID if the next decision throws", async () => {
  const { id } = await launch();
  await run();
  const decide = vi.spyOn(decisions, "provision").mockImplementationOnce(() => {
    throw new Error("unexpected");
  });
  try {
    await run();
  } finally {
    decide.mockRestore();
  }
  const s = await state(id);
  expect(s.serviceId).toBeTruthy();
  expect(s.serviceId).toBe(provider.services.get(s.name));
  expect(s.desired).toBe("destroyed");
  await drain();
  expect(provider.services.size).toBe(0);
  expect((await state(id)).phase).toBe("failed");
});

it("never schedules removal for a replacement while the create receipt is outstanding", async () => {
  const { id } = await launch();
  await run();
  const claim = (await store.claim(scope, images))!;
  const result = await execute({ ...runtime(), ...claim });
  const { name } = claim.row.state;
  const original = provider.services.get(name)!;
  await store.destroy("user", id);
  now += 60001;
  provider.services.set("renamed", original);
  provider.services.set(name, "replacement");
  await run();
  expect((await state(id)).phase).toBe("cleanup_failed");
  await store.commit(claim, result);
  expect(await store.late(id)).toEqual([{ serviceId: original }]);
  await store.retryCleanup(id, scope);
  await drain();
  expect((await state(id)).phase).toBe("cleanup_failed");
  expect(provider.calls).not.toContain("destroy");
  expect(provider.services.get(name)).toBe("replacement");
  expect(provider.services.get("renamed")).toBe(original);
  expect(await reconcile(runtime())).toMatchObject({
    unmatched: 2,
    needsReview: 1,
  });
});
