import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { execute } from "../src/execution";
import { vault } from "../src/crypto";
import { cleanupSteps, provisionSteps, type Step } from "../src/db";
import { FakeProvider } from "./fake";
import { testDatabase } from "./database";
import { type Provider, ProviderError } from "../src/provider";
import { Store, type Claim } from "../src/store";

let db: Awaited<ReturnType<typeof testDatabase>>;
let store: Store, provider: FakeProvider, claim: Claim;
const scope = { projectId: "demo", environmentId: "trials" };
const images = { flatnotes: "fake" };
const now = 1000;
beforeAll(async () => {
  db = await testDatabase();
  store = new Store(db.db, vault(randomBytes(32)), () => now);
  await store.launch("owner", "flatnotes", randomUUID());
  claim = (await store.claim(scope, images))!;
});
afterAll(() => db.close());
beforeEach(() => {
  provider = new FakeProvider();
});

function input(step: Step, cleanup = false) {
  const data = structuredClone(claim);
  data.job.step = step;
  if (cleanup) data.row.state.desired = "destroyed";
  return { ...data, store, provider, scope, images, jitter: () => 0 };
}

it("executes one operation per step across a deferred domain and explicit deploy", async () => {
  provider.hooks.domain = async () => {
    delete provider.hooks.domain;
    throw new ProviderError("invalid");
  };
  const lookup = provider.deployment.bind(provider);
  const deploy = vi
    .spyOn<Provider, "deployment">(provider, "deployment")
    .mockImplementationOnce(async (service) => {
      await lookup(service);
      return null;
    });
  const data = input("resolve");
  data.row.state.creationMarker = randomUUID();
  for (const [index, step] of provisionSteps.entries()) {
    expect(data.job.step).toBe(step);
    data.job.attempts = step === "inspect" ? 2 : 0;
    const start = provider.calls.length;
    const result = await execute(data);
    expect(provider.calls.slice(start)).toHaveLength(
      step === "resolve" ? 2 : 1,
    );
    if (step === "probe") {
      expect(result.kind).toBe("ready");
      break;
    }
    expect(result).toMatchObject({
      kind: "next",
      step: provisionSteps[index + 1],
    });
    if (result.kind !== "next") throw Error("Missing next step");
    Object.assign(data.row.state, result.patch);
    data.job.step = result.step;
  }
  expect(deploy.mock.calls.map(([, trigger]) => trigger)).toEqual([
    false,
    true,
  ]);
  expect(provider.calls).toEqual([
    "imageAccessible",
    "find",
    "create",
    "limits",
    "domain",
    "variables",
    "attach",
    "deployment",
    "deployment",
    "status",
    "domain",
    "probe",
  ]);
});

it("requires a separate verification step even after deletion succeeds", async () => {
  const data = input("locate", true);
  data.row.state.createAttempted = true;
  data.row.state.serviceId = "owned";
  provider.services.set(data.row.state.name, "owned");
  for (const step of cleanupSteps) {
    expect(data.job.step).toBe(step);
    const result = await execute(data);
    if (step === "verify") {
      expect(result.kind).toBe("done");
    } else {
      if (result.kind !== "next") throw Error("Missing cleanup step");
      Object.assign(data.row.state, result.patch);
      data.job.step = result.step;
    }
  }
  expect(provider.calls).toEqual(["find", "destroy", "find"]);
});

it("uses read-only lookups when a prior write is ambiguous", async () => {
  const create = input("create");
  create.replay = true;
  expect(await execute(create)).toEqual({ kind: "retry", delay: 2000 });
  expect(provider.calls).toEqual(["find"]);

  const trigger = input("trigger");
  trigger.replay = true;
  trigger.row.state.serviceId = "owned";
  const deploy = vi
    .spyOn<Provider, "deployment">(provider, "deployment")
    .mockResolvedValue(null);
  expect(await execute(trigger)).toMatchObject({ kind: "retry" });
  expect(deploy).toHaveBeenCalledWith(
    expect.objectContaining({ serviceId: "owned" }),
    false,
  );
});

it("rejects the wrong job, desired state, scope or deadline before provider IO", async () => {
  const wrongProject = input("create");
  wrongProject.row.state.projectId = "elsewhere";
  const timedOut = input("create");
  timedOut.row.state.deadline = now;
  for (const data of [
    input("remove"),
    input("create", true),
    wrongProject,
    timedOut,
    input("verify"),
  ]) {
    expect(await execute(data)).toMatchObject({ kind: "fail" });
  }
  expect(provider.calls).toEqual([]);
});

it("a pending deployment and a failed probe both back off without advancing", async () => {
  const data = input("poll");
  data.row.state.serviceId = "owned";
  data.row.state.deploymentId = "deployment";
  data.row.state.domain = { id: "domain", hostname: "trial.invalid" };
  vi.spyOn<Provider, "status">(provider, "status").mockResolvedValue("pending");
  provider.probe = async () => false;
  for (const step of ["poll", "probe"] as const) {
    data.job.step = step;
    expect(await execute(data)).toMatchObject({ kind: "retry" });
  }
});

it.each([...provisionSteps, ...cleanupSteps])(
  "treats provider denial during %s as a failure",
  async (step) => {
    const data = input(
      step,
      cleanupSteps.some((s) => s === step),
    );
    Object.assign(data.row.state, {
      createAttempted: true,
      serviceId: "owned",
      deploymentId: "deployment",
      domain: { id: "domain", hostname: "trial.invalid" },
    });
    for (const method of [
      "imageAccessible",
      "find",
      "create",
      "limits",
      "domain",
      "variables",
      "attach",
      "deployment",
      "status",
      "probe",
      "destroy",
    ] as const) {
      provider.hooks[method] = async () => {
        throw new ProviderError("denied");
      };
    }
    expect(await execute(data)).toMatchObject({
      kind: "fail",
      message: expect.stringContaining("denied"),
    });
  },
);
