import {
  assertNever,
  next,
  type CleanupResult,
  type CleanupOutcome,
} from "./types";

export function cleanup(result: CleanupResult): CleanupOutcome {
  switch (result.step) {
    case "locate":
      if (!result.createAttempted) return { kind: "done" };
      if (result.found && result.known !== result.found)
        return {
          kind: "fail",
          message: "Resource ownership mismatch. Operator review required.",
        };
      if (result.found)
        return next("remove", "Trial service located.", {
          ...result.late,
          serviceId: result.found,
        });
      // An empty inventory cannot settle a create with an unknown outcome.
      return result.known
        ? { kind: "done", serviceId: result.known }
        : { kind: "retry" };
    case "remove":
      return result.absent
        ? { kind: "done" }
        : next("verify", "Deletion requested. Checking removal.");
    case "verify":
      return result.absent ? { kind: "done" } : { kind: "retry" };
    default:
      return assertNever(result);
  }
}
