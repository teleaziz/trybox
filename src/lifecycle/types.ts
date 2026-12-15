import type { State, Step } from "../db";
import type { Domain } from "../provider";

export type ProvisionResult =
  | { step: "resolve"; accessible: boolean }
  | { step: "create"; serviceId: string | null }
  | { step: "limits" }
  | { step: "domain"; domain: Domain | null }
  | { step: "variables" }
  | { step: "attach" }
  | { step: "inspect"; deploymentId: string | null; attempts: number }
  | { step: "trigger"; deploymentId: string | null }
  | {
      step: "poll";
      status: "pending" | "success" | "failed";
      hasDomain: boolean;
    }
  | { step: "lateDomain"; domain: Domain }
  | { step: "probe"; healthy: boolean };

export type CleanupResult =
  | { step: "locate"; createAttempted: false }
  | {
      step: "locate";
      createAttempted: true;
      known?: string;
      found: string | null;
      late?: Pick<State, "deploymentId" | "domain">;
    }
  | { step: "remove"; absent: boolean }
  | { step: "verify"; absent: boolean };

export type Infrastructure = Pick<
  State,
  "serviceId" | "deploymentId" | "domain"
>;
export type Next<S extends Step = Step> = {
  kind: "next";
  step: S;
  message?: string;
  patch?: Infrastructure;
};
export type Failure = { kind: "fail"; message: string };
export type Done = { kind: "done"; serviceId?: string };
export type ProvisionOutcome =
  | Next<ProvisionResult["step"]>
  | Failure
  | { kind: "retry" }
  | { kind: "ready" };
export type CleanupOutcome =
  Next<CleanupResult["step"]> | Failure | { kind: "retry" } | Done;

export function next<S extends Step>(
  step: S,
  message: string,
  patch?: Infrastructure,
): Next<S> {
  return { kind: "next", step, message, patch };
}

export function assertNever(_result: never): never {
  throw new Error("Unhandled lifecycle result");
}
