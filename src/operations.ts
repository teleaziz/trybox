import { specs, type Images } from "./catalog";
import type { State, Step } from "./db";
import type { CleanupResult, ProvisionResult } from "./lifecycle/types";
import {
  ProviderError,
  type Provider,
  type Service,
  type Target,
} from "./provider";
import type { Claim, Store } from "./store";
import type { track } from "./telemetry";

export interface Runtime {
  store: Store;
  provider: Provider;
  scope: Omit<Target, "name">;
  images: Images;
  track?: typeof track;
  duration?: number;
  jitter?: () => number;
}
export type Input = Runtime & Claim;

function target(s: State): Target {
  return {
    name: s.name,
    projectId: s.projectId!,
    environmentId: s.environmentId!,
  };
}
function service(s: State): Service {
  if (!s.serviceId) throw new ProviderError("conflict");
  return { ...target(s), serviceId: s.serviceId };
}
function assignDomain({ provider, row }: Input) {
  return provider.domain(service(row.state), specs[row.state.templateId].port);
}

// Provisioning replay and cleanup must agree on identity. A name is only a
// lookup key. Recover a lost create response using the marker sent at creation.
async function locate({ provider, store, row }: Input) {
  const trial = target(row.state);
  let known = row.state.serviceId;
  const late: Pick<State, "domain" | "deploymentId"> = {};
  for (const receipt of await store.late(row.id)) {
    if (receipt.serviceId) {
      if (known && known !== receipt.serviceId)
        throw new ProviderError("conflict");
      known = receipt.serviceId;
    }
    if (receipt.domain) late.domain = receipt.domain;
    if (receipt.deploymentId) late.deploymentId = receipt.deploymentId;
  }
  const found = await provider.find(
    known ? { ...trial, serviceId: known } : trial,
  );
  if (found && !known) {
    const marker = row.state.creationMarker;
    if (
      !marker ||
      !(await provider.matchesCreation({ ...trial, serviceId: found }, marker))
    )
      throw new ProviderError("conflict");
    known = found;
  }
  if (found && known !== found) throw new ProviderError("conflict");
  return { known, found, late };
}

// Every durable job must produce a result tagged with its own step.
type Operations = {
  [S in Step]: (
    input: Input,
  ) => Promise<Extract<ProvisionResult | CleanupResult, { step: S }>>;
};
export const operations: Operations = {
  async resolve({ provider, row }) {
    const accessible = await provider.imageAccessible(row.state.image!);
    if (accessible && (await provider.find(target(row.state))))
      throw new ProviderError("conflict");
    return { step: "resolve", accessible };
  },
  async create(input) {
    const { provider, row, replay } = input;
    const serviceId = replay
      ? (await locate(input)).found
      : await provider.create(target(row.state), row.state.creationMarker!);
    return { step: "create", serviceId };
  },
  async limits({ provider, row }) {
    await provider.limits(service(row.state));
    return { step: "limits" };
  },
  async domain(input) {
    try {
      return { step: "domain", domain: await assignDomain(input) };
    } catch (error) {
      // Some images need a deployment before Railway can assign a domain.
      if (error instanceof ProviderError && error.kind === "invalid")
        return { step: "domain", domain: null };
      throw error;
    }
  },
  async variables({ provider, store, row }) {
    const login = store.vault.open(row.id, row.state.secret!);
    await provider.variables(service(row.state), {
      TRYBOX_USERNAME: login.username,
      TRYBOX_PASSWORD: login.password,
    });
    return { step: "variables" };
  },
  async attach({ provider, row }) {
    await provider.attach(service(row.state), row.state.image!);
    return { step: "attach" };
  },
  async inspect({ provider, row, job }) {
    const deploymentId = await provider.deployment(service(row.state), false);
    return { step: "inspect", deploymentId, attempts: job.attempts };
  },
  async trigger({ provider, row, replay }) {
    const deploymentId = await provider.deployment(service(row.state), !replay);
    return { step: "trigger", deploymentId };
  },
  async poll({ provider, row }) {
    const status = await provider.status(
      service(row.state),
      row.state.deploymentId!,
    );
    return { step: "poll", status, hasDomain: !!row.state.domain };
  },
  async lateDomain(input) {
    return { step: "lateDomain", domain: await assignDomain(input) };
  },
  async probe({ provider, row }) {
    const healthy = await provider.probe(
      row.state.domain!.hostname,
      row.state.templateId,
    );
    return { step: "probe", healthy };
  },
  async locate(input) {
    if (!input.row.state.createAttempted)
      return { step: "locate", createAttempted: false };
    return { step: "locate", createAttempted: true, ...(await locate(input)) };
  },
  async remove({ provider, row, job }) {
    const owned = service(row.state);
    if (job.attempts && (await provider.find(owned)) === null)
      return { step: "remove", absent: true };
    await provider.destroy(owned);
    return { step: "remove", absent: false };
  },
  async verify({ provider, row }) {
    return {
      step: "verify",
      absent: (await provider.find(service(row.state))) === null,
    };
  },
};
