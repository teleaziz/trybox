import { trialMs } from "./catalog";
import { provisionSteps, type Step } from "./db";
import { cleanup } from "./lifecycle/cleanup";
import { provision } from "./lifecycle/provision";
import type { ProvisionResult, Infrastructure } from "./lifecycle/types";
import { operations, type Input, type Runtime } from "./operations";
import { ProviderError, RequestNotSent } from "./provider";
import type { Decision } from "./store";
import type { StepDiagnostic } from "./telemetry";

export type { Runtime } from "./operations";

type Retry = Extract<Decision, { kind: "retry" }>;
function retry({ job, jitter }: Input, unsent = false): Retry {
  const delay = Math.min(
    15000,
    Math.round(
      2000 *
        2 ** Math.min(3, job.attempts) *
        (1 + (jitter ?? Math.random)() * 0.2),
    ),
  );
  return unsent ? { kind: "retry", delay, unsent } : { kind: "retry", delay };
}

function isProvisionStep(step: Step): step is ProvisionResult["step"] {
  return provisionSteps.some((candidate) => candidate === step);
}

const mismatch = {
  kind: "fail",
  message: "Resource ownership mismatch. Operator review required.",
  diagnostic: { errorKind: "conflict" },
} as const;

// One claim authorizes one operation. Only Store.commit can advance the job.
export async function execute(
  input: Input,
): Promise<Decision & { diagnostic?: StepDiagnostic }> {
  const {
    row: { state },
    job: { step },
    scope,
    store,
    images,
  } = input;
  const launching = isProvisionStep(step);
  if (
    !Object.hasOwn(operations, step) ||
    state.desired !== (launching ? "running" : "destroyed") ||
    state.projectId !== scope.projectId ||
    state.environmentId !== scope.environmentId ||
    state.mode !== "railway"
  )
    return mismatch;
  if (store.clock() >= state.deadline)
    return { kind: "fail", message: "Deadline reached.", timeout: true };
  if (state.serviceId && !(await store.canUseService(input))) return mismatch;
  if (
    (step === "resolve" || step === "attach") &&
    (!state.image || state.image !== images[state.templateId])
  )
    return {
      kind: "fail",
      message:
        step === "resolve"
          ? "Template is unavailable."
          : "Template has changed. Launch a fresh trial.",
    };

  let completed: ProvisionResult | undefined;
  try {
    let outcome;
    if (launching) {
      completed = await operations[step](input);
      outcome = provision(completed);
    } else {
      outcome = cleanup(await operations[step](input));
    }
    switch (outcome.kind) {
      case "retry":
        return retry(input);
      case "ready":
        return { kind: "ready", duration: input.duration ?? trialMs };
      case "next":
        return step === "attach" ? { ...outcome, delay: 4000 } : outcome;
      case "fail":
      case "done":
        return outcome;
    }
  } catch (error) {
    // Never forward the exception, its message, or any request variables.
    const diagnostic: StepDiagnostic =
      error instanceof ProviderError
        ? { errorKind: error.kind, ...error.diagnostic }
        : { errorKind: "unexpected" };
    // A successful write can still be followed by a decision error. Commit
    // the returned identifiers with the failure so cleanup can use them.
    if (completed) {
      const patch: Infrastructure = {};
      if ("serviceId" in completed && completed.serviceId)
        patch.serviceId = completed.serviceId;
      if ("domain" in completed && completed.domain)
        patch.domain = completed.domain;
      if ("deploymentId" in completed && completed.deploymentId)
        patch.deploymentId = completed.deploymentId;
      return {
        kind: "fail",
        message: "Launch could not continue. Operator review required.",
        patch,
        diagnostic,
      };
    }
    if (error instanceof ProviderError) {
      if (error.kind === "retry") {
        // A blocked lookup says nothing about the original write.
        const unsent =
          error instanceof RequestNotSent &&
          !input.replay &&
          (step === "create" || step === "trigger");
        return { ...retry(input, unsent), diagnostic };
      }
      if (error.kind === "conflict") return { ...mismatch, diagnostic };
      if (error.kind === "denied")
        return {
          kind: "fail",
          message: "Railway denied the request. Operator review required.",
          diagnostic,
        };
    }
    return {
      kind: "fail",
      diagnostic,
      message: launching
        ? "App setup failed."
        : "Removal failed. Operator review required.",
    };
  }
}

export async function tick(runtime: Runtime, only?: string) {
  const claim = await runtime.store.claim(runtime.scope, runtime.images, only);
  if (!claim) return false;
  const started = performance.now();
  const { diagnostic, ...result } = await execute({ ...runtime, ...claim });
  const durationMs = Math.round(performance.now() - started);
  // The transaction can reject a stale step or turn a late result into a timeout.
  const { outcome, at } = await runtime.store.commit(claim, result);
  const { row, job } = claim;
  runtime.track?.(row, {
    event: "trial.step",
    step: job.step,
    durationMs,
    outcome,
    ...(outcome === "fail" && (result.kind !== "fail" || result.timeout)
      ? { errorKind: "deadline" }
      : outcome === "fail" || outcome === "retry"
        ? diagnostic
        : undefined),
  });
  if (outcome === "ready")
    runtime.track?.(row, {
      event: "trial.ready",
      durationMs: at - row.state.createdAt,
    });
  if (outcome === "done")
    runtime.track?.(row, {
      event: "trial.finished",
      outcome: row.state.outcome!,
      lifetimeMs: at - row.state.createdAt,
    });
  return true;
}
