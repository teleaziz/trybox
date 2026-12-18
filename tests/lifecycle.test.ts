import { templateIds } from "../src/catalog";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { randomBytes, randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { jobs, type Step } from "../src/db";
import { vault } from "../src/crypto";
import { Store } from "../src/store";
import { FakeProvider } from "./fake";
import { testDatabase } from "./database";
import { tick } from "../src/execution";
import { track } from "../src/telemetry";
import { loop } from "../src/loop";
import { ProviderError } from "../src/provider";
import { api } from "../src/api";

let database: Awaited<ReturnType<typeof testDatabase>>;
let now: number, store: Store, provider: FakeProvider;
const scope = { projectId: "fake", environmentId: "test" };
const images = Object.fromEntries(templateIds.map((id) => [id, "fake"]));
const runtime = () => ({ store, provider, scope, images });
const launch = (owner = "user") =>
  store.launch(owner, "flatnotes", randomUUID());
const current = (id: string) => store.get("user", id).then((r) => r.state);
beforeAll(async () => {
  database = await testDatabase();
});
beforeEach(async () => {
  await database.db.execute(sql`truncate sessions cascade`);
  now = Date.now();
  store = new Store(database.db, vault(randomBytes(32)), () => now);
  provider = new FakeProvider();
});
afterAll(() => database.close());
async function run(until?: Step) {
  for (let i = 0; i < 40; i++) {
    const [pending] = await database.db.select().from(jobs);
    if (!pending || pending.step === until) return;
    now = Math.max(now, pending.due);
    await tick(runtime());
  }
  throw new Error("Did not settle");
}
describe("Durable lifecycle", () => {
  it("logs the original time to ready and verified cleanup without private fields", async () => {
    const { id, state } = await launch();
    await run("probe");
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      const rt = { ...runtime(), track };
      await tick(rt);
      const ready = now;
      now += 5000;
      await store.destroy("user", id);
      await run("verify");
      await tick(rt);
      const entries = log.mock.calls.map(([line]) => JSON.parse(line));
      const base = { sessionId: id, template: "flatnotes" };
      expect(entries).toEqual([
        {
          ...base,
          message: "trial.step",
          event: "trial.step",
          step: "probe",
          durationMs: expect.any(Number),
          outcome: "ready",
        },
        {
          ...base,
          message: "trial.ready",
          event: "trial.ready",
          durationMs: ready - state.createdAt,
        },
        {
          ...base,
          message: "trial.step",
          event: "trial.step",
          step: "verify",
          durationMs: expect.any(Number),
          outcome: "done",
        },
        {
          ...base,
          message: "trial.finished",
          event: "trial.finished",
          lifetimeMs: now - state.createdAt,
          outcome: "destroyed",
        },
      ]);
    } finally {
      log.mockRestore();
    }
  });

  it.each(["stale", "fail"])(
    "does not count a successful probe committed as %s as a launch",
    async (outcome) => {
      const { id } = await launch();
      await run("probe");
      provider.hooks.probe = async () => {
        if (outcome === "stale") await store.destroy("user", id);
        else now += 180001;
      };
      const record = vi.fn<typeof track>();
      await tick({ ...runtime(), track: record });
      expect(record).toHaveBeenCalledTimes(1);
      expect(record.mock.calls[0][1]).toMatchObject({
        event: "trial.step",
        step: "probe",
        outcome,
      });
      if (outcome === "fail")
        expect(record.mock.calls[0][1]).toHaveProperty("errorKind", "deadline");
      else expect(record.mock.calls[0][1]).not.toHaveProperty("errorKind");
    },
  );

  it.each(["invalid", "unexpected", "retry"] as const)(
    "logs only safe fields when removal returns %s",
    async (errorKind) => {
      const { id } = await launch();
      await run();
      await store.destroy("user", id);
      await run("remove");
      const detail = {
        operation: "RemoveService",
        errorSource: "graphql",
        httpStatus: 200,
        graphqlCode: "BAD_USER_INPUT",
      } as const;
      const privateValue = randomUUID();
      provider.hooks.destroy = async () => {
        const context = { ...detail, extra: privateValue };
        const error =
          errorKind === "unexpected"
            ? new Error()
            : new ProviderError(errorKind, context);
        error.message = privateValue;
        error.name = privateValue;
        throw error;
      };
      const log = vi.spyOn(console, "log").mockImplementation(() => {});
      const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        await tick({ ...runtime(), track });
        const retry = errorKind === "retry";
        expect(log).toHaveBeenCalledTimes(retry ? 1 : 0);
        expect(errorLog).toHaveBeenCalledTimes(retry ? 0 : 1);
        const output = retry ? log : errorLog;
        expect(JSON.parse(output.mock.calls[0][0])).toEqual({
          message: "trial.step",
          ...(retry ? {} : { level: "error" }),
          event: "trial.step",
          step: "remove",
          sessionId: id,
          template: "flatnotes",
          durationMs: expect.any(Number),
          outcome: retry ? "retry" : "fail",
          errorKind,
          ...(errorKind === "unexpected" ? {} : detail),
        });
      } finally {
        errorLog.mockRestore();
        log.mockRestore();
      }
      const persisted = JSON.stringify([
        await current(id),
        await store.history(id),
      ]);
      expect(persisted).not.toContain(privateValue);
      expect(persisted).not.toContain("RemoveService");
      if (errorKind !== "retry")
        expect(await current(id)).toMatchObject({
          phase: "cleanup_failed",
          cleanupError: "Removal failed. Operator review required.",
        });
    },
  );

  it("finishes the current step on shutdown without claiming a second launch", async () => {
    const first = await launch();
    now++;
    const second = await launch();
    const controller = new AbortController();
    provider.hooks.imageAccessible = async () => controller.abort();

    await loop(runtime(), controller.signal);

    expect(provider.calls).toEqual(["imageAccessible", "find"]);
    expect(await database.db.select().from(jobs)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: first.id, step: "create" }),
        expect.objectContaining({ id: second.id, step: "resolve" }),
      ]),
    );
    expect((await current(second.id)).phase).toBe("queued");
  });

  it("never claims legacy jobs from another provider", async () => {
    const { id } = await launch();
    await database.db.execute(sql`update sessions
      set state = jsonb_set(state, '{mode}', '"fake"') where id = ${id}`);
    expect(await tick(runtime())).toBe(false);
    expect(provider.calls).toHaveLength(0);
  });

  it("stops before consuming a creation slot if the registry denies anonymous pulls", async () => {
    provider.imageAccessible = async () => false;
    const { id } = await launch();
    await run();
    expect(await current(id)).toMatchObject({
      phase: "failed",
      error: expect.stringContaining("GHCR"),
    });
    expect(provider.calls).toEqual([]);
  });
  it("allows one scoped cleanup retry after denial and preserves the launch failure", async () => {
    const { id } = await launch();
    await expect(store.retryCleanup(id, scope)).rejects.toMatchObject({
      status: 409,
    });
    provider.hooks.status = async () => {
      throw new ProviderError("invalid");
    };
    provider.hooks.destroy = async () => {
      throw new ProviderError("denied");
    };
    await run();
    await expect(
      store.retryCleanup(id, { ...scope, projectId: "unrelated" }),
    ).rejects.toMatchObject({ status: 409 });
    delete provider.hooks.destroy;
    now += 200000;
    await store.retryCleanup(id, scope);
    await expect(store.retryCleanup(id, scope)).rejects.toMatchObject({
      status: 409,
    });
    await run();
    expect(provider.services.size).toBe(0);
    expect(await current(id)).toMatchObject({
      phase: "failed",
      error: "App setup failed.",
    });
    expect((await current(id)).cleanupError).toBeUndefined();
  });
  it("deduplicates competing clicks and checks capacity under lock", async () => {
    const key = randomUUID();
    const rows = await Promise.all(
      Array.from({ length: 4 }, () => store.launch("user", "flatnotes", key)),
    );
    expect(new Set(rows.map((r) => r.id)).size).toBe(1);
    await expect(store.launch("user", "pocketbase", key)).rejects.toMatchObject(
      { status: 409 },
    );
    await launch();
    await expect(launch()).rejects.toMatchObject({ status: 429 });
    for (const user of ["b", "c"]) {
      await launch(user);
      await launch(user);
    }
    await expect(launch("d")).rejects.toMatchObject({ status: 429 });
    // A single runner can interleave two launches while the others wait.
    const queued = await database.db.select().from(jobs);
    for (const [i, job] of queued.entries()) {
      expect(await tick(runtime(), job.id)).toBe(i < 2);
    }
  });
  it("starts expiry at readiness, encrypts secrets, sweeps after browser close", async () => {
    const { id } = await launch();
    now += 9000;
    await run();
    const row = await store.get("user", id);
    expect(row.state.phase).toBe("ready");
    expect(row.state.expiresAt).toBe(now + 1800000);
    const login = store.view(row, true).credentials!;
    expect(login.password.length).toBeGreaterThan(20);
    expect(
      JSON.stringify([row, await store.history(id), await store.list("user")]),
    ).not.toContain(login.password);
    now += 1800000;
    expect(store.view(row, true).credentials).toBeNull();
    await store.sweep();
    await run();
    expect(await current(id)).toMatchObject({ phase: "expired" });
    expect((await current(id)).secret).toBeUndefined();
    expect(store.view(await store.get("user", id), true).url).toBeNull();
    expect(provider.services.size).toBe(0);
  });
  it("reconciles a lost create response and a restarted worker without recreating", async () => {
    provider.hooks.create = async () => {
      throw new ProviderError("retry");
    };
    const { id } = await launch();
    await run("create");
    await tick(runtime());
    store = new Store(database.db, store.vault, () => now);
    await run();
    expect((await current(id)).phase).toBe("ready");
    expect(provider.calls.filter((x) => x === "create")).toHaveLength(1);
  });
  it("ignores a second result after scheduling a retry for the same step", async () => {
    const { id } = await launch();
    const step = (await store.claim(scope, images))!;
    await store.commit(step, { kind: "retry", delay: 2000 });
    await store.commit(step, { kind: "next", step: "create" });
    expect(await database.db.select().from(jobs)).toEqual([
      { id, step: "resolve", due: now + 2000, attempts: 1 },
    ]);
  });

  it("resumes a saved create immediately on restart and retains the late ID", async () => {
    const { id } = await launch();
    await run("create");
    const interrupted = (await store.claim(scope, images))!;
    const serviceId = await provider.create(
      {
        ...scope,
        name: interrupted.row.state.name,
      },
      interrupted.row.state.creationMarker!,
    );
    store = new Store(database.db, store.vault, () => now);
    expect(await tick(runtime())).toBe(true);
    expect((await current(id)).serviceId).toBe(serviceId);
    await store.commit(interrupted, {
      kind: "next",
      step: "limits",
      patch: { serviceId },
    });
    expect(await store.late(id)).toEqual([{ serviceId }]);
    await run();
    expect((await current(id)).phase).toBe("ready");
    expect(provider.calls.filter((x) => x === "create")).toHaveLength(1);
  });
  it.each(["create", "deployment", "probe"] as const)(
    "honors cancellation during %s",
    async (method) => {
      const { id } = await launch();
      provider.hooks[method] = async () => {
        await store.destroy("user", id);
      };
      await run();
      expect((await current(id)).phase).toBe("destroyed");
      expect(provider.services.size).toBe(0);
      expect((await store.history(id)).some((e) => e.phase === "ready")).toBe(
        false,
      );
      if (method !== "probe") expect(await store.late(id)).toHaveLength(1);
    },
  );
  it("retries transient cleanup, repeated deletes remain idempotent", async () => {
    const { id } = await launch();
    await run();
    provider.hooks.destroy = async () => {
      delete provider.hooks.destroy;
      throw new ProviderError("retry");
    };
    await store.destroy("user", id);
    await store.destroy("user", id);
    await run();
    expect((await store.destroy("user", id)).state.phase).toBe("destroyed");
    expect(provider.calls.filter((x) => x === "destroy")).toHaveLength(2);
    expect(provider.services.size).toBe(0);
  });
  it("stops before retrying deletion when another service takes the name", async () => {
    const { id } = await launch();
    await run();
    const { name } = await current(id);
    provider.hooks.destroy = async () => {
      provider.services.set(name, "replacement");
      throw new ProviderError("retry");
    };
    await store.destroy("user", id);
    await run();
    expect((await current(id)).phase).toBe("cleanup_failed");
    expect(provider.calls.filter((call) => call === "destroy")).toHaveLength(1);
    expect(provider.services.get(name)).toBe("replacement");
  });
  it("preserves the original failure when deletion is denied", async () => {
    const { id } = await launch();
    provider.hooks.status = async () => {
      throw new ProviderError("invalid");
    };
    provider.hooks.destroy = async () => {
      throw new ProviderError("denied");
    };
    await run();
    expect(await current(id)).toMatchObject({
      phase: "cleanup_failed",
      error: "App setup failed.",
      cleanupError: expect.stringContaining("denied"),
    });
    expect(provider.services.size).toBe(1);
  });
  it("stops cleanup retries at its own deadline", async () => {
    const { id } = await launch();
    await run();
    provider.hooks.destroy = async () => {
      throw new ProviderError("retry");
    };
    await store.destroy("user", id);
    await run("remove");
    await tick(runtime());
    now += 180001;
    await run();
    expect((await current(id)).phase).toBe("cleanup_failed");
  });
  it("quarantines unrecognized IDs instead of deleting by name", async () => {
    const { id } = await launch();
    await run();
    provider.services.set((await current(id)).name, "unrelated");
    await store.destroy("user", id);
    await run();
    expect((await current(id)).phase).toBe("cleanup_failed");
    expect(provider.calls).not.toContain("destroy");
  });
  it("does not duplicate an explicit trigger after an ambiguous response", async () => {
    const { id } = await launch();
    let triggers = 0;
    const rt = {
      ...runtime(),
      provider: Object.assign(provider, {
        deployment: async (_s: unknown, trigger: boolean) => {
          if (trigger) {
            triggers++;
            throw new ProviderError("retry");
          }
          return triggers ? "existing" : null;
        },
      }),
    };
    for (let i = 0; i < 20; i++) {
      await tick(rt);
      now += 5000;
    }
    expect(triggers).toBe(1);
    expect((await current(id)).phase).toBe("ready");
  });
});
it("requires invites and rejects cross-owner access, cross-origin writes and template overrides", async () => {
  const origin = "https://trybox.test";
  const invites = [randomUUID(), randomUUID()];
  const app = api(store, { origin, invites }, database.notifications);
  const request = (
    path: string,
    cookie = "",
    method = "GET",
    data?: unknown,
    source = origin,
  ) =>
    app.request(origin + "/api/" + path, {
      method,
      headers: { origin: source, cookie, "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
  const login = async (inviteCode: string) =>
    (await request("login", "", "POST", { inviteCode })).headers
      .get("set-cookie")!
      .split(";")[0];
  const me = await request("me");
  expect(await me.json()).toEqual({ authenticated: false });
  expect(me.headers.has("set-cookie")).toBe(false);
  expect((await request("sessions")).status).toBe(401);
  const a = await login(invites[0]),
    b = await login(invites[1]);
  expect(await (await request("templates", a)).json()).toEqual(
    templateIds.map((id) => expect.objectContaining({ id, enabled: true })),
  );
  const payload = { templateId: "flatnotes", idempotencyKey: randomUUID() };
  for (const extra of [
    { templateId: "unregistered" },
    { image: "unknown" },
    { command: "echo" },
    { variables: {} },
  ])
    expect(
      (await request("sessions", a, "POST", { ...payload, ...extra })).status,
    ).toBe(400);
  expect(
    (await request("sessions", a, "POST", payload, "https://another.test"))
      .status,
  ).toBe(403);
  const response = await request("sessions", a, "POST", payload);
  expect(response.status).toBe(202);
  const { id } = await response.json();
  await run();
  for (const method of ["GET", "PUT"]) {
    expect(
      (await request("sessions/" + id + "/preview", a, method)).status,
    ).toBe(404);
  }
  for (const suffix of ["", "/events"])
    expect((await request("sessions/" + id + suffix, b)).status).toBe(404);
  expect((await request("sessions/" + id, b, "DELETE")).status).toBe(404);
  expect(await (await request("sessions", b)).json()).toEqual([]);
  expect(
    (await (await request("sessions/" + id, a)).json()).credentials.password,
  ).toBeTruthy();
});

it("records unmatched services for review without scheduling deletion", async () => {
  const { id } = await launch();
  await run();
  const state = await current(id);
  const inventory = [
    { id: state.serviceId!, name: state.name },
    { id: "foreign", name: state.name + "-copy" },
  ];
  expect(await store.review(scope.projectId, inventory)).toBe(1);
  expect(await store.review(scope.projectId, inventory)).toBe(1);
  const { quarantine } = await import("../src/db");
  expect(await database.db.select().from(quarantine)).toMatchObject([
    { service: "foreign" },
  ]);
  expect(await tick(runtime())).toBe(false);
  expect(provider.calls).not.toContain("destroy");
});

it("defers a rejected pre-deployment domain and probes only after binding", async () => {
  const { id } = await launch();
  provider.hooks.domain = async () => {
    delete provider.hooks.domain;
    throw new ProviderError("invalid");
  };
  await run();
  expect((await current(id)).phase).toBe("ready");
  expect(provider.calls.slice(-3)).toEqual(["status", "domain", "probe"]);
});

it("records expired launch intent before accepting a late create response", async () => {
  const { id } = await launch();
  provider.hooks.create = async () => {
    now += 180001;
    await store.sweep();
  };
  await run();
  expect(await current(id)).toMatchObject({
    phase: "failed",
    error: "Launch timed out.",
  });
  expect(await store.late(id)).toHaveLength(1);
  expect(provider.services.size).toBe(0);
});

it("reconciles an ambiguous delete after the service disappeared", async () => {
  const { id } = await launch();
  await run();
  const target = await current(id);
  provider.hooks.destroy = async () => {
    provider.services.delete(target.name);
    delete provider.hooks.destroy;
    throw new ProviderError("retry");
  };
  await store.destroy("user", id);
  await run();
  expect((await current(id)).phase).toBe("destroyed");
  expect(provider.services.size).toBe(0);
  expect(provider.calls.filter((call) => call === "destroy")).toHaveLength(1);
});

it("keeps a renamed service under review when only a late receipt has its ID", async () => {
  const { id } = await launch();
  await run("create");
  provider.hooks.create = async () => {
    await store.destroy("user", id);
    const name = (await current(id)).name;
    const serviceId = provider.services.get(name)!;
    provider.services.delete(name);
    provider.services.set("renamed", serviceId);
  };
  await run();
  expect((await current(id)).serviceId).toBeUndefined();
  expect(await store.late(id)).toHaveLength(1);
  expect(await current(id)).toMatchObject({
    phase: "cleanup_failed",
    cleanupError: expect.stringContaining("ownership mismatch"),
  });
  expect(provider.calls).not.toContain("destroy");
  expect(provider.services.size).toBe(1);
});
