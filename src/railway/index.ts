import { specs, ready, isTemplateId, templateIds } from "../catalog";
import type { TemplateId } from "../contracts";
import {
  ProviderError,
  RequestNotSent,
  type Provider,
  type Service,
  type Target,
} from "../provider";
import { client, type RailwayOptions } from "./client";
import * as op from "./operations.generated";
import { imageAccessible } from "./registry";

const conflict = () => new ProviderError("conflict");
const ids = ({ environmentId, serviceId }: Service) => ({
  environmentId,
  serviceId,
});
function requireSuccess(value: boolean, operation: string) {
  if (value !== true)
    throw new ProviderError("retry", { operation, errorSource: "unconfirmed" });
}

function allowedHost(hostname: string) {
  return /^[a-z0-9][a-z0-9-]{0,62}(?:\.up)?\.railway\.app$/.test(hostname);
}

export class RailwayProvider implements Provider {
  readonly imageAccessible = imageAccessible;
  private readonly request;
  private readonly scope;
  private readonly checkBinding;

  constructor(opts: RailwayOptions) {
    this.scope = {
      projectId: opts.projectId,
      environmentId: opts.environmentId,
    };
    this.request = client(opts);
    this.checkBinding = opts.tokenType === "project";
  }

  private check(target: Target) {
    if (
      !target.projectId ||
      !target.environmentId ||
      target.projectId !== this.scope.projectId ||
      target.environmentId !== this.scope.environmentId ||
      !/^trybox-[a-f0-9]{24}$/.test(target.name)
    )
      throw conflict();
  }

  async inventory() {
    const target = this.scope;
    const { project, projectToken } = await this.request(op.InventoryDocument, {
      projectId: target.projectId,
      checkBinding: this.checkBinding,
    });
    if (
      this.checkBinding &&
      (projectToken?.projectId !== target.projectId ||
        projectToken.environmentId !== target.environmentId)
    )
      throw new ProviderError("denied");
    // Railway may create the service in every non-fork environment.
    if (
      project.id !== target.projectId ||
      project.environments.edges.length !== 1 ||
      project.environments.edges[0].node.id !== target.environmentId ||
      project.services.pageInfo.hasNextPage !== false ||
      project.services.edges.some(
        ({ node }) =>
          !node.id || !node.name || node.projectId !== target.projectId,
      )
    )
      throw conflict();

    return project.services.edges.map(({ node }) => node);
  }

  async deploymentCount(service: Service) {
    this.check(service);
    const { deployments } = await this.request(op.TrialDeploymentsDocument, {
      input: { ...this.scope, serviceId: service.serviceId },
    });
    if (
      deployments.edges.some(
        ({ node }) =>
          node.serviceId !== service.serviceId ||
          node.projectId !== service.projectId ||
          node.environmentId !== service.environmentId,
      )
    )
      throw conflict();
    return (
      deployments.edges.length + (deployments.pageInfo.hasNextPage ? "+" : "")
    );
  }

  async find(target: Target) {
    this.check(target);
    const services = await this.inventory();
    // A renamed service, reused name, or truncated inventory must never prove absence.
    const matches = services.filter(
      (s) =>
        s.name === target.name ||
        ("serviceId" in target && s.id === target.serviceId),
    );
    if (!matches.length) return null;
    const [match] = matches;
    if (
      matches.length !== 1 ||
      !match.id ||
      match.name !== target.name ||
      match.projectId !== target.projectId ||
      ("serviceId" in target && match.id !== target.serviceId)
    )
      throw conflict();
    return match.id;
  }

  async create(target: Target, marker: string) {
    this.check(target);
    if (!marker) throw conflict();
    const { serviceCreate: created } = await this.request(op.CreateDocument, {
      input: {
        ...this.scope,
        name: target.name,
        variables: { TRYBOX_CREATION_ID: marker },
      },
    });
    if (
      !created.id ||
      created.name !== target.name ||
      created.projectId !== target.projectId
    )
      throw conflict();
    return created.id;
  }

  async matchesCreation(service: Service, marker: string) {
    this.check(service);
    if (!service.serviceId || !marker) throw conflict();
    // Only this comparison leaves the adapter. Never log or persist variables.
    const { variables } = await this.request(op.CreationMarkerDocument, {
      ...this.scope,
      serviceId: service.serviceId,
    });
    return variables.TRYBOX_CREATION_ID === marker;
  }

  private async instance(service: Service) {
    this.check(service);
    const { serviceInstance: current } = await this.request(
      op.InstanceDocument,
      ids(service),
    );
    if (
      current.serviceId !== service.serviceId ||
      current.environmentId !== service.environmentId ||
      current.service.id !== service.serviceId ||
      current.service.name !== service.name ||
      current.service.projectId !== service.projectId
    )
      throw conflict();
    return current;
  }

  async limits(service: Service) {
    await this.instance(service);
    const result = await this.request(op.ApplyLimitsDocument, {
      input: { ...ids(service), memoryGB: 0.5, vCPUs: 0.5 },
    });
    requireSuccess(result.serviceInstanceLimitsUpdate, "ApplyLimits");
  }

  private async existingDomain(service: Service) {
    const {
      domains: { serviceDomains },
    } = await this.instance(service);
    const [domain] = serviceDomains;
    if (
      serviceDomains.length > 1 ||
      (domain &&
        (!domain.id ||
          domain.serviceId !== service.serviceId ||
          domain.environmentId !== service.environmentId))
    )
      throw conflict();
    return domain;
  }

  async domain(service: Service, port: number) {
    const domain =
      (await this.existingDomain(service)) ??
      (
        await this.request(op.AddDomainDocument, {
          input: { ...ids(service), targetPort: port },
        })
      ).serviceDomainCreate;
    if (
      !domain.id ||
      domain.serviceId !== service.serviceId ||
      domain.environmentId !== service.environmentId ||
      domain.targetPort !== port ||
      !allowedHost(domain.domain)
    )
      throw conflict();
    return { id: domain.id, hostname: domain.domain };
  }

  async variables(service: Service, env: Record<string, string>) {
    const { TRYBOX_USERNAME, TRYBOX_PASSWORD } = env;
    if (!TRYBOX_USERNAME || !TRYBOX_PASSWORD || Object.keys(env).length !== 2)
      throw new ProviderError("invalid");
    await this.instance(service);
    const result = await this.request(op.SetVariablesDocument, {
      input: {
        ...this.scope,
        serviceId: service.serviceId,
        skipDeploys: true,
        variables: { TRYBOX_USERNAME, TRYBOX_PASSWORD },
      },
    });
    requireSuccess(result.variableCollectionUpsert, "SetVariables");
  }

  async attach(service: Service, image: string) {
    if (!image || !templateIds.some((id) => specs[id].image === image))
      throw new ProviderError("invalid");
    const { source, latestDeployment } = await this.instance(service);
    if (source?.repo || (source?.image && source.image !== image))
      throw conflict();
    if (source?.image === image) return;
    if (latestDeployment) throw conflict();
    const result = await this.request(op.AttachImageDocument, {
      ...ids(service),
      input: { source: { image } },
    });
    requireSuccess(result.serviceInstanceUpdate, "AttachImage");
  }

  async deployment(service: Service, trigger: boolean) {
    const current = await this.instance(service).catch((error: unknown) => {
      if (trigger && error instanceof ProviderError && error.kind === "retry")
        throw new RequestNotSent(error.diagnostic);
      throw error;
    });
    if (current.latestDeployment) return current.latestDeployment.id;
    if (!trigger) return null;
    if (!current.source?.image || current.source.repo) throw conflict();
    return (await this.request(op.DeployDocument, ids(service)))
      .serviceInstanceDeployV2;
  }

  async status(service: Service, deploymentId: string) {
    this.check(service);
    const { deployment } = await this.request(op.PollDeploymentDocument, {
      id: deploymentId,
    });
    if (
      deployment.id !== deploymentId ||
      deployment.serviceId !== service.serviceId ||
      deployment.environmentId !== service.environmentId ||
      deployment.projectId !== service.projectId
    )
      throw conflict();
    if (deployment.status === "SUCCESS") return "success";
    if (
      [
        "FAILED",
        "CRASHED",
        "REMOVED",
        "REMOVING",
        "SKIPPED",
        "CANCELED",
        "CANCELLED",
      ].includes(deployment.status)
    )
      return "failed";
    return "pending";
  }

  async probe(hostname: string, id: TemplateId) {
    if (!allowedHost(hostname) || !isTemplateId(id))
      throw new ProviderError("invalid");
    try {
      const response = await fetch(
        "https://" + hostname + specs[id].probe.path,
        {
          redirect: "manual",
          signal: AbortSignal.timeout(5000),
        },
      );
      return await ready(id, response);
    } catch {
      return false;
    }
  }

  async destroy(service: Service) {
    if ((await this.find(service)) === null) return;
    const domain = await this.existingDomain(service);
    if (domain)
      requireSuccess(
        (await this.request(op.RemoveDomainDocument, { id: domain.id }))
          .serviceDomainDelete,
        "RemoveDomain",
      );
    requireSuccess(
      (
        await this.request(op.RemoveServiceDocument, {
          id: service.serviceId,
          environmentId: service.environmentId,
        })
      ).serviceDelete,
      "RemoveService",
    );
    // The worker persists the verification step separately and calls find again.
  }
}
