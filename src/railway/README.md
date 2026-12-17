# Railway adapter

[Architecture](../../docs/architecture.md) · [Deployment](../../docs/deployment.md) · [Cleanup](../../docs/operations.md)

The [adapter](index.ts) implements the worker’s [provider interface](../provider.ts) using [typed GraphQL operations](operations.graphql). The [HTTP client](client.ts) handles authentication, response classification and rate limits. The [registry client](registry.ts) verifies anonymous image access separately.

## Test without Railway

Run from the repository root. These checks use mocked HTTP responses.

```sh
pnpm exec vitest run src/railway/provider.test.ts tests/recovery.test.ts
pnpm typecheck
```

## Update GraphQL operations

Edit [operations.graphql](operations.graphql), then regenerate [operations.generated.ts](operations.generated.ts) using one of the following commands.

```sh
# Use the public GraphQL endpoint
pnpm codegen

# Or use a local introspection snapshot
RAILWAY_SCHEMA_FILE=./schema.json pnpm codegen
```

Run `pnpm typecheck`, review the generated diff and commit both files together. The worker imports the generated documents at runtime. Keeping them in Git lets builds and tests run without fetching the Railway schema.

The checked-in operations were validated against a [Railway CLI schema](https://raw.githubusercontent.com/railwayapp/cli/master/src/gql/schema.json) with SHA-256 `f0a36b06a723a638597f47c97e16e927365033655b0fe2f3693d15cf8b6d2e3c`. The upstream branch can change.

## Provider guarantees and limits

- **Scope.** The inventory check requires one environment, a complete service list and matching project IDs. Project tokens must match the configured project and environment. Run the initial lookup before service creation.
- **Identity.** Create includes a random `TRYBOX_CREATION_ID`. If no ID was recorded, recovery reads unrendered variables scoped to the candidate service and returns only the marker comparison. The exact name and every known service ID must agree.
- **Configuration.** The worker checks the catalog pin before attaching an image. The adapter rejects an unrelated image or repository. The login update accepts only the two temporary login variables. HTTPS probes reject redirects and send no management credentials.
- **Retries.** Management requests time out after eight seconds. HTTP 429 and 503 responses with a valid `Retry-After` pause management requests for jobs and inventory checks. A local refusal or a failed deployment preflight can prove a mutation was never sent. A transport error during a mutation requires reconciliation.
- **Deletion.** The adapter checks identity, removes any generated domain and requests service deletion in the configured environment. A separate inventory read verifies absence. Partial data or authorization failures cannot establish removal.

Schema checks do not verify token permissions, marker visibility, effective resource limits or domain release. Follow the [live verification procedure](../../docs/deployment.md#4-verify-one-live-trial) before inviting users.
