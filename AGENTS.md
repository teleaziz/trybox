# Trybox contributor guide

Read the [README](README.md) and [architecture guide](docs/architecture.md) before changing the lifecycle. Keep code, dependencies and configuration in this repository.

## Development

- Use strict TypeScript. Keep Railway calls in the worker and generate operation types from the public schema. See the [adapter guide](src/railway/README.md).
- Keep provisioning and cleanup in separate pure TypeScript functions. Use typed asynchronous operations for provider calls and enforce deadlines in the worker. Render persisted state in the UI.
- Persist intent before a remote write and infrastructure IDs immediately afterward. Reconcile ambiguous outcomes before retrying. Run job steps sequentially on the PostgreSQL connection holding the worker advisory lock. Check the session version before committing. Keep network requests outside database transactions.
- Cancellation takes priority over late provisioning results. Record late IDs, invalidate conflicting work and recheck ownership before cleanup. A denied request cannot prove absence.
- Delete only services positively tied to an owned session in the configured project and environment. Quarantine mismatches. Never delete by name prefix.
- Keep management tokens in worker secrets. Encrypt temporary credentials and exclude secrets from logs, events, URLs and fixtures. Enforce ownership on every session route, including event streams.
- Use reviewed, digest-pinned images. Reject arbitrary images, commands and environment overrides. Keep trial workloads separate from the platform database.

## Verification

Use the fake provider by default. Run `pnpm typecheck` and the relevant [tests](README.md#development). Cover duplicate launches, ambiguous writes, cancellation, competing worker startup, worker restart, expiry with the browser closed, repeated deletion and failed cleanup.

Live trials incur charges and consume creation slots. Keep them explicit, bounded and confined to a designated trial project. Report the checks performed, unresolved provider behavior and any remaining resources. Keep the [deployment](docs/deployment.md) and [operations](docs/operations.md) guides current.
