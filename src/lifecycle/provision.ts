import {
  assertNever,
  next,
  type ProvisionResult,
  type ProvisionOutcome,
} from "./types";

export function provision(result: ProvisionResult): ProvisionOutcome {
  switch (result.step) {
    case "resolve":
      return result.accessible
        ? next("create", "Environment checked.")
        : {
            kind: "fail",
            message:
              "The pinned image is unavailable for anonymous pulls. Check GHCR package visibility and digest.",
          };
    case "create":
      return result.serviceId
        ? next("limits", "Trial service created.", {
            serviceId: result.serviceId,
          })
        : { kind: "retry" };
    case "limits":
      return next("domain", "Resource limits applied.");
    case "domain":
      return result.domain
        ? next("variables", "Domain assigned.", { domain: result.domain })
        : next("variables", "Domain deferred until deployment.");
    case "variables":
      return next("attach", "Temporary login configured.");
    case "attach":
      return next("inspect", "Image attached.");
    case "inspect":
    case "trigger":
      if (result.deploymentId)
        return next("poll", "Deployment started.", {
          deploymentId: result.deploymentId,
        });
      // Only an inspection can authorize an explicit deployment.
      if (result.step === "inspect" && result.attempts >= 2)
        return { kind: "next", step: "trigger" };
      return { kind: "retry" };
    case "poll":
      if (result.status === "failed")
        return { kind: "fail", message: "Deployment failed." };
      if (result.status === "pending") return { kind: "retry" };
      return next(
        result.hasDomain ? "probe" : "lateDomain",
        "Deployment complete. Checking the app.",
      );
    case "lateDomain":
      return next("probe", "Domain assigned.", { domain: result.domain });
    case "probe":
      return result.healthy ? { kind: "ready" } : { kind: "retry" };
    default:
      return assertNever(result);
  }
}
