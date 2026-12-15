import type { Runtime } from "./operations";
import { Problem } from "./store";

type ReviewRuntime = Pick<Runtime, "provider" | "scope" | "store">;

// Read versions before observing Railway. A concurrent stop, retry or new
// lease invalidates the observation. No provider request runs in a transaction.
export async function reconcile({ store, scope, provider }: ReviewRuntime) {
  const rows = await store.reconciliationTargets(scope);
  const outsideScope = await store.outsideScope(scope);
  const inventory = await provider.inventory();
  let unavailable = 0,
    reopened = 0,
    needsReview = 0,
    errors = 0;
  for (const { id, state: s, version } of rows) {
    if (s.phase === "cleanup_failed" && s.cleanupRetryAt === undefined)
      needsReview++;
    const matches = inventory.filter(
      (service) => service.id === s.serviceId || service.name === s.name,
    );
    const owned =
      matches.length === 1 &&
      matches[0].id === s.serviceId &&
      matches[0].name === s.name;
    if (s.desired === "destroyed") {
      if (
        owned &&
        s.phase === s.outcome &&
        (await store.observe(scope, id, version, "reappeared"))
      )
        reopened++;
      continue;
    }
    if (
      (s.phase !== "ready" && s.phase !== "unavailable") ||
      !s.expiresAt ||
      s.expiresAt <= store.clock()
    )
      continue;
    let healthy = false;
    if (owned && s.deploymentId && s.serviceId && s.domain) {
      try {
        const status = await provider.status(
          { ...scope, name: s.name, serviceId: s.serviceId },
          s.deploymentId,
        );
        healthy =
          status === "success" &&
          (await provider.probe(s.domain.hostname, s.templateId));
      } catch {
        // Failed management reads tell us nothing about the service's health.
        errors++;
        continue;
      }
    }
    if (!healthy) unavailable++;
    const observed = healthy ? "ready" : "unavailable";
    if (s.phase !== observed) await store.observe(scope, id, version, observed);
  }
  const unmatched = await store.review(
    scope.projectId,
    inventory,
    scope.environmentId,
  );
  return {
    unmatched,
    unavailable,
    reopened,
    needsReview,
    outsideScope,
    errors,
  };
}

// Explicit worker CLI only. With no ID, a renamed resource could otherwise
// look absent. Every live service must belong to another identified session.
export async function confirmAbsent(
  { store, scope, provider }: ReviewRuntime,
  id: string,
) {
  const rows = await store.reconciliationTargets(scope);
  const target = rows.find((row) => row.id === id);
  if (
    !target ||
    target.state.phase !== "cleanup_failed" ||
    target.state.serviceId ||
    !target.state.createAttempted ||
    target.state.desired !== "destroyed"
  )
    throw new Problem(
      409,
      "Expected a failed cleanup with unresolved creation.",
    );
  const inventory = await provider.inventory();
  if (
    inventory.some(
      (service) =>
        service.name === target.state.name ||
        !rows.some(
          (row) =>
            row.id !== id &&
            row.state.name === service.name &&
            row.state.serviceId === service.id,
        ),
    )
  )
    throw new Problem(
      409,
      "Unresolved services remain in the trial inventory.",
    );
  await store.confirmAbsent(id, scope, target.version);
}
