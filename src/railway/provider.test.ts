import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { RequestNotSent } from "../provider";
import { specs } from "../catalog";
import { RailwayProvider } from "./index";
import type { InventoryQuery, InstanceQuery } from "./operations.generated";

const scope = { projectId: "trials", environmentId: "sandbox" };
const target = { ...scope, name: "trybox-" + "a".repeat(24) };
const service = { ...target, serviceId: "service" };
const marker = randomUUID();
const { serviceId, environmentId } = service;
const node = { id: serviceId, projectId: target.projectId, name: target.name };
const image = specs.flatnotes.image!;
const domain = {
  id: "domain",
  serviceId,
  environmentId,
  domain: "trial.up.railway.app",
  targetPort: 8080,
};
const deployment = {
  ...scope,
  serviceId,
  id: "deployment",
  status: "SUCCESS" as const,
};
const railway = new RailwayProvider({
  ...scope,
  tokenType: "project",
  token: randomUUID(),
});

function inventory(
  nodes: (typeof node)[] = [node],
  hasNextPage = false,
): InventoryQuery {
  return {
    projectToken: scope,
    project: {
      id: scope.projectId,
      environments: { edges: [{ node: { id: scope.environmentId } }] },
      services: {
        edges: nodes.map((node) => ({ node })),
        pageInfo: { hasNextPage },
      },
    },
  };
}
function instance(
  patch: Partial<InstanceQuery["serviceInstance"]> = {},
): InstanceQuery {
  return {
    serviceInstance: {
      service: node,
      serviceId,
      environmentId,
      latestDeployment: null,
      source: null,
      domains: { serviceDomains: [] },
      ...patch,
    },
  };
}

const network = vi.fn<typeof fetch>();
const respond = (...results: unknown[]) => {
  for (const data of results)
    network.mockResolvedValueOnce(Response.json({ data }));
};
const operation = (index: number) =>
  JSON.parse(String(network.mock.calls[index][1]?.body));
beforeEach(() => vi.stubGlobal("fetch", network.mockReset()));
afterEach(() => vi.unstubAllGlobals());

test("refuses to check unregistered images before contacting GHCR", async () => {
  expect(
    await railway.imageAccessible(image.replace("flatnotes", "unknown")),
  ).toBe(false);
  expect(network).not.toHaveBeenCalled();
});

test("checks public GHCR access without sending the Railway token", async () => {
  const digest = "sha256:" + "a".repeat(64);
  const pin = "ghcr.io/example/trybox-flatnotes@" + digest;
  const temporary = randomUUID();
  network.mockResolvedValueOnce(new Response(null, { status: 401 }));
  expect(await railway.imageAccessible(pin)).toBe(false);
  expect(network.mock.calls[0][1]?.headers).toBeUndefined();
  network
    .mockResolvedValueOnce(Response.json({ token: temporary }))
    .mockResolvedValueOnce(
      new Response(null, { headers: { "docker-content-digest": digest } }),
    );
  expect(await railway.imageAccessible(pin)).toBe(true);
  expect(network.mock.calls[2][1]?.method).toBe("HEAD");
  expect(
    new Headers(network.mock.calls[2][1]?.headers).get("Authorization") ===
      "Bearer " + temporary,
  ).toBe(true);
  network
    .mockResolvedValueOnce(Response.json({ token: temporary }))
    .mockResolvedValueOnce(
      new Response(null, { headers: { "docker-content-digest": "different" } }),
    );
  expect(await railway.imageAccessible(pin)).toBe(false);
  network.mockResolvedValueOnce(new Response(null, { status: 503 }));
  await expect(railway.imageAccessible(pin)).rejects.toMatchObject({
    kind: "retry",
  });
});

test("resolves only an exact random session name, creates an empty service and sets limits", async () => {
  respond(
    inventory([{ ...node, name: target.name + "-other" }]),
    { serviceCreate: node },
    instance(),
    { serviceInstanceLimitsUpdate: true },
  );
  expect(await railway.find(target)).toBeNull();
  expect(await railway.create(target, marker)).toBe(serviceId);
  await railway.limits(service);
  expect(operation(1).variables.input).toEqual({
    ...target,
    variables: { TRYBOX_CREATION_ID: marker },
  });
  expect(operation(3).variables.input).toEqual({
    environmentId,
    serviceId,
    memoryGB: 0.5,
    vCPUs: 0.5,
  });
  const headers = new Headers(network.mock.calls[0][1]?.headers);
  expect(headers.has("Project-Access-Token")).toBe(true);
  expect(headers.has("Authorization")).toBe(false);
});

test("reconciles an existing domain, variables, image and auto-deployment", async () => {
  const attached = instance({
    source: { image, repo: null },
    latestDeployment: deployment,
  });
  respond(
    instance(),
    { serviceDomainCreate: domain },
    instance({ domains: { serviceDomains: [domain] } }),
    instance(),
    { variableCollectionUpsert: true },
    instance(),
    { serviceInstanceUpdate: true },
    attached,
    attached,
    { deployment },
  );
  const created = await railway.domain(service, 8080);
  expect(await railway.domain(service, 8080)).toEqual(created);
  await railway.variables(service, {
    TRYBOX_USERNAME: randomUUID(),
    TRYBOX_PASSWORD: randomUUID(),
  });
  expect(operation(4).variables.input.skipDeploys).toBe(true);
  await railway.attach(service, image);
  await railway.attach(service, image);
  expect(await railway.deployment(service, true)).toBe(deployment.id);
  expect(await railway.status(service, deployment.id)).toBe("success");
  expect(network).toHaveBeenCalledTimes(10);
});

test("triggers deployment only after inspection and rejects another deployment", async () => {
  const attached = instance({ source: { image, repo: null } });
  respond(
    attached,
    attached,
    { serviceInstanceDeployV2: deployment.id },
    { deployment },
  );
  expect(await railway.deployment(service, false)).toBeNull();
  expect(await railway.deployment(service, true)).toBe(deployment.id);
  expect(operation(2).query).toContain("serviceInstanceDeployV2");
  await expect(railway.status(service, "different")).rejects.toMatchObject({
    kind: "conflict",
  });
});

test("refuses multiple environments or mismatched project-token scope", async () => {
  const multiple = inventory();
  multiple.project.environments.edges.push({ node: { id: "production" } });
  respond(multiple, {
    ...inventory(),
    projectToken: { ...scope, environmentId: "production" },
  });
  await expect(railway.destroy(service)).rejects.toMatchObject({
    kind: "conflict",
  });
  await expect(railway.destroy(service)).rejects.toMatchObject({
    kind: "denied",
  });
  expect(network).toHaveBeenCalledTimes(2);
});

test.each(["60", new Date(60_000).toUTCString()])(
  "honors Retry-After %s across calls",
  async (value) => {
    const provider = new RailwayProvider({
      ...scope,
      tokenType: "workspace",
      token: randomUUID(),
    });
    vi.useFakeTimers({ now: 0 });
    try {
      network.mockResolvedValueOnce(
        new Response(null, { status: 429, headers: { "Retry-After": value } }),
      );
      respond({ ...inventory([]), projectToken: undefined });
      const dispatched = provider.create(target, marker);
      await expect(dispatched).rejects.toMatchObject({ kind: "retry" });
      await expect(dispatched).rejects.not.toBeInstanceOf(RequestNotSent);
      vi.setSystemTime(59_999);
      await expect(provider.create(target, marker)).rejects.toBeInstanceOf(
        RequestNotSent,
      );
      await expect(provider.find(service)).rejects.toMatchObject({
        kind: "retry",
      });
      expect(network).toHaveBeenCalledTimes(1);
      vi.setSystemTime(60_000);
      expect(await provider.find(service)).toBeNull();
      expect(operation(1).variables.checkBinding).toBe(false);
      const headers = new Headers(network.mock.calls[0][1]?.headers);
      expect(headers.has("Authorization")).toBe(true);
      expect(headers.has("Project-Access-Token")).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  },
);

test("removes only the verified service and its domain, then tolerates repeated cleanup", async () => {
  respond(
    inventory(),
    instance({ domains: { serviceDomains: [domain] } }),
    { serviceDomainDelete: true },
    { serviceDelete: true },
    inventory([]),
  );
  await railway.destroy(service);
  expect(operation(2).variables.id).toBe(domain.id);
  expect(operation(3).variables).toEqual({ id: serviceId, environmentId });
  await railway.destroy(service);
  expect(network).toHaveBeenCalledTimes(5);
});

test("identifies the rejected delete without forwarding GraphQL messages or arbitrary codes", async () => {
  const privateValue = randomUUID();
  for (const code of ["BAD_USER_INPUT", privateValue]) {
    respond(inventory(), instance());
    network.mockResolvedValueOnce(
      Response.json({
        data: { serviceDelete: true },
        errors: [
          {
            message: privateValue,
            extensions: { code, details: privateValue },
          },
        ],
      }),
    );
    const failure = railway.destroy(service);
    await expect(failure).rejects.toMatchObject({
      kind: "invalid",
      message: "invalid",
      diagnostic: {
        operation: "RemoveService",
        errorSource: "graphql",
        httpStatus: 200,
        graphqlCode: code === privateValue ? undefined : code,
      },
    });
    await failure.catch((error) =>
      expect(JSON.stringify(error)).not.toContain(privateValue),
    );
  }
});

test("distinguishes a failed domain removal from a failed service removal", async () => {
  respond(inventory(), instance({ domains: { serviceDomains: [domain] } }));
  network.mockResolvedValueOnce(new Response(null, { status: 503 }));
  await expect(railway.destroy(service)).rejects.toMatchObject({
    kind: "retry",
    diagnostic: {
      operation: "RemoveDomain",
      errorSource: "http",
      httpStatus: 503,
    },
  });
  expect(network).toHaveBeenCalledTimes(3);
});

test.each([
  inventory([{ ...node, id: "other" }]),
  inventory([{ ...node, name: "renamed" }]),
  inventory([node, { ...node, id: "duplicate" }]),
  inventory([], true),
  inventory([{ ...node, projectId: "other" }]),
])("quarantines conflicting or incomplete inventory", async (data) => {
  respond(data);
  await expect(railway.destroy(service)).rejects.toMatchObject({
    kind: "conflict",
  });
  expect(network).toHaveBeenCalledTimes(1);
});

test("fails closed on GraphQL errors with partial data and HTTP failures", async () => {
  network
    .mockResolvedValueOnce(
      Response.json({
        data: inventory([]),
        errors: [{ message: "Forbidden " + randomUUID() }],
      }),
    )
    .mockResolvedValueOnce(new Response(null, { status: 403 }))
    .mockResolvedValueOnce(new Response(null, { status: 429 }));
  await expect(railway.find(service)).rejects.toMatchObject({
    kind: "denied",
    message: "denied",
  });
  await expect(railway.destroy(service)).rejects.toMatchObject({
    kind: "denied",
  });
  await expect(railway.find(service)).rejects.toMatchObject({ kind: "retry" });
});

test("rejects cross-project requests, arbitrary hosts, unpinned images and extra variables before IO", async () => {
  await expect(
    railway.destroy({ ...service, projectId: "platform" }),
  ).rejects.toMatchObject({ kind: "conflict" });
  await expect(railway.probe("localhost", "flatnotes")).rejects.toMatchObject({
    kind: "invalid",
  });
  await expect(
    railway.attach(service, image.replace("flatnotes", "unreviewed")),
  ).rejects.toMatchObject({ kind: "invalid" });
  await expect(
    railway.attach(
      service,
      image.replace(/sha256:.+$/, "sha256:" + "0".repeat(64)),
    ),
  ).rejects.toMatchObject({ kind: "invalid" });
  await expect(
    railway.attach(service, "unreviewed:latest"),
  ).rejects.toMatchObject({ kind: "invalid" });
  await expect(
    railway.variables(service, {
      TRYBOX_USERNAME: randomUUID(),
      TRYBOX_PASSWORD: randomUUID(),
      PORT: "1",
    }),
  ).rejects.toMatchObject({ kind: "invalid" });
  expect(network).not.toHaveBeenCalled();
});

test("checks a real application response without credentials or redirects", async () => {
  network
    .mockResolvedValueOnce(new Response("<title>flatnotes</title>"))
    .mockResolvedValueOnce(new Response("warming up"))
    .mockResolvedValueOnce(
      Response.json({ code: 200, message: "API is healthy.", data: {} }),
    );
  expect(await railway.probe(domain.domain, "flatnotes")).toBe(true);
  expect(await railway.probe(domain.domain, "flatnotes")).toBe(false);
  expect(await railway.probe(domain.domain, "pocketbase")).toBe(true);
  expect(network.mock.calls[0][1]?.headers).toBeUndefined();
  expect(network.mock.calls[0][1]?.redirect).toBe("manual");
});

test.each(["vikunja", "grafana"] as const)(
  "checks %s readiness only for its own seeded app",
  async (id) => {
    const path = "/_trybox/" + id;
    network
      .mockResolvedValueOnce(new Response("warming up"))
      .mockResolvedValueOnce(new Response(id + " ready"));
    expect(await railway.probe(domain.domain, id)).toBe(false);
    expect(await railway.probe(domain.domain, id)).toBe(true);
    expect(network.mock.calls[0][0]).toBe("https://" + domain.domain + path);
  },
);

test("checks the creation marker only on the candidate in the trial scope", async () => {
  respond(
    { variables: { TRYBOX_CREATION_ID: marker } },
    { variables: { TRYBOX_CREATION_ID: randomUUID() } },
    { variables: {} },
  );
  expect(await railway.matchesCreation(service, marker)).toBe(true);
  expect(operation(0).variables).toEqual({ ...scope, serviceId });
  expect(operation(0).query).toContain("unrendered: true");
  expect(await railway.matchesCreation(service, marker)).toBe(false);
  expect(await railway.matchesCreation(service, marker)).toBe(false);
  await expect(
    railway.matchesCreation({ ...service, projectId: "other" }, marker),
  ).rejects.toMatchObject({ kind: "conflict" });
  network.mockResolvedValueOnce(
    Response.json({
      data: { variables: { TRYBOX_CREATION_ID: marker } },
      errors: [{ message: "Forbidden" }],
    }),
  );
  await expect(railway.matchesCreation(service, marker)).rejects.toMatchObject({
    kind: "denied",
  });
  expect(network).toHaveBeenCalledTimes(4);
});

test("distinguishes failed deployment preflight from an ambiguous deployment mutation", async () => {
  network.mockResolvedValueOnce(new Response(null, { status: 503 }));
  await expect(railway.deployment(service, true)).rejects.toBeInstanceOf(
    RequestNotSent,
  );
  respond(instance({ source: { image, repo: null } }));
  network.mockResolvedValueOnce(new Response(null, { status: 503 }));
  const dispatched = railway.deployment(service, true);
  await expect(dispatched).rejects.toMatchObject({ kind: "retry" });
  await expect(dispatched).rejects.not.toBeInstanceOf(RequestNotSent);
  respond(
    instance({ source: { image, repo: null }, latestDeployment: deployment }),
  );
  expect(await railway.deployment(service, false)).toBe(deployment.id);
  expect(
    network.mock.calls.map((_, i) => operation(i).query.split("(")[0]),
  ).toEqual([
    "query Instance",
    "query Instance",
    "mutation Deploy",
    "query Instance",
  ]);
});
