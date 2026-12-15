import { expect, expectTypeOf, it } from "vitest";
import type { cleanupSteps, provisionSteps } from "../src/db";
import { cleanup } from "../src/lifecycle/cleanup";
import { provision } from "../src/lifecycle/provision";
import type { CleanupResult, ProvisionResult } from "../src/lifecycle/types";
import type { operations } from "../src/operations";

const domain = { id: "domain", hostname: "trial.invalid" };

it("covers every saved step and ties each operation to its own result", () => {
  expectTypeOf<ProvisionResult["step"]>().toEqualTypeOf<
    (typeof provisionSteps)[number]
  >();
  expectTypeOf<CleanupResult["step"]>().toEqualTypeOf<
    (typeof cleanupSteps)[number]
  >();
  expectTypeOf<Awaited<ReturnType<typeof operations.probe>>>().toEqualTypeOf<{
    step: "probe";
    healthy: boolean;
  }>();
});

it("carries the service ID into configuration and waits for an ambiguous create", () => {
  expect(provision({ step: "resolve", accessible: false }).kind).toBe("fail");
  expect(provision({ step: "create", serviceId: null })).toEqual({
    kind: "retry",
  });
  expect(provision({ step: "create", serviceId: "owned" })).toMatchObject({
    kind: "next",
    step: "limits",
    patch: { serviceId: "owned" },
  });
});

it("waits for automatic deployment before authorizing a single trigger", () => {
  for (const attempts of [0, 1, 2]) {
    const outcome = provision({
      step: "inspect",
      deploymentId: null,
      attempts,
    });
    expect(outcome).toEqual(
      attempts < 2 ? { kind: "retry" } : { kind: "next", step: "trigger" },
    );
  }
  expect(provision({ step: "trigger", deploymentId: null })).toEqual({
    kind: "retry",
  });
  for (const result of [
    { step: "inspect", deploymentId: "auto", attempts: 2 },
    { step: "trigger", deploymentId: "explicit" },
  ] as const) {
    expect(provision(result)).toMatchObject({
      kind: "next",
      step: "poll",
      patch: { deploymentId: result.deploymentId },
    });
  }
});

it("persists a domain when assigned and requires a successful probe for readiness", () => {
  const early = provision({ step: "domain", domain });
  expect(early).toMatchObject({ step: "variables", patch: { domain } });
  expect(provision({ step: "domain", domain: null })).toMatchObject({
    step: "variables",
  });
  expect(
    provision({ step: "poll", status: "failed", hasDomain: true }).kind,
  ).toBe("fail");
  expect(
    provision({ step: "poll", status: "pending", hasDomain: true }).kind,
  ).toBe("retry");
  for (const hasDomain of [false, true]) {
    expect(
      provision({ step: "poll", status: "success", hasDomain }),
    ).toMatchObject({
      kind: "next",
      step: hasDomain ? "probe" : "lateDomain",
    });
  }
  expect(provision({ step: "lateDomain", domain })).toMatchObject({
    step: "probe",
    patch: { domain },
  });
  expect(provision({ step: "probe", healthy: false }).kind).toBe("retry");
  expect(provision({ step: "probe", healthy: true }).kind).toBe("ready");
});

it("distinguishes a missing known service from an unresolved creation", () => {
  expect(cleanup({ step: "locate", createAttempted: false })).toEqual({
    kind: "done",
  });
  const empty = { step: "locate", createAttempted: true, found: null } as const;
  expect(cleanup(empty)).toEqual({ kind: "retry" });
  expect(cleanup({ ...empty, known: "owned" })).toEqual({
    kind: "done",
    serviceId: "owned",
  });
});

it("rejects mismatched ownership and carries late IDs into removal", () => {
  const result = {
    step: "locate",
    createAttempted: true,
    known: "owned",
    late: { deploymentId: "late", domain },
  } as const;
  expect(cleanup({ ...result, found: "other" }).kind).toBe("fail");
  expect(
    cleanup({ ...result, known: undefined, found: "unverified" }).kind,
  ).toBe("fail");
  expect(cleanup({ ...result, found: "owned" })).toMatchObject({
    kind: "next",
    step: "remove",
    patch: { serviceId: "owned", deploymentId: "late", domain },
  });
});

it("keeps removal pending until absence is confirmed", () => {
  expect(cleanup({ step: "remove", absent: false })).toMatchObject({
    kind: "next",
    step: "verify",
  });
  expect(cleanup({ step: "remove", absent: true })).toEqual({ kind: "done" });
  expect(cleanup({ step: "verify", absent: false })).toEqual({ kind: "retry" });
  expect(cleanup({ step: "verify", absent: true })).toEqual({ kind: "done" });
});
