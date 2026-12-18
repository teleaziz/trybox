# Deploy Trybox on Railway

[Back to Trybox](../README.md) · [Architecture](architecture.md) · [Operations](operations.md)

Trybox runs a web service and a continuously running worker against the same PostgreSQL database. The worker creates and deletes services in a second Railway project. Live requests can incur charges and consume service creation slots.

## Test the platform image locally

With Docker running and Linux amd64 support enabled, run these commands from the repository root.

```sh
docker build --platform linux/amd64 -t trybox-platform:local .
node tests/platform-smoke.mjs
```

The [smoke test](../tests/platform-smoke.mjs) starts an isolated PostgreSQL 17 instance and the production web image. It verifies worker exclusion and restart, invite authentication and cleanup with a fake provider. It interrupts the database listener to test event replay and restarts the web process to check session recovery. It exposes no host ports and stops both containers on exit. No Railway token is needed.

## 1. Separate the projects

| Project | Services | Access |
| --- | --- | --- |
| Platform | Web, worker, PostgreSQL | Give only the web service a public domain. Use the internal database URL. |
| Trials | One temporary service per session | Use a dedicated project with exactly one environment. Assign each trial its own generated domain. |

Start with a project token scoped to the trial environment. Verify that the token can create, inspect and remove services. If you need a workspace token, use a dedicated trial workspace and review [token permissions](https://docs.railway.com/integrations/api).

Keep access invitation-only. Trial apps share a private network and use ephemeral storage. Never give them a platform database URL, management credentials or real customer data.

## 2. Verify the app images

Each entry in [src/templates.json](../src/templates.json) pins a public GitHub Container Registry (GHCR) image by SHA-256 digest. The four bundled images include the launcher, authentication setup and sample data. You can use them directly. From a checkout with dependencies installed, run

```sh
pnpm template list
pnpm check:images
```

The first command lists catalog entries. The second checks anonymous access to each exact digest. Both work without environment files or a Railway account. For a single app, run `pnpm check:images flatnotes`.

To change an image, [publish the tested build](../templates/README.md#publish-and-deploy), update the app’s `image` field in the catalog and commit the change. Deploy the same revision to web and worker. Wait for in-progress launches to finish before changing pins. A worker that sees a changed digest before attachment will fail that launch and schedule cleanup.

## 3. Configure the services

For local runs against Railway, use `pnpm setup:env` to generate private files from [.env.example](../.env.example) and [.env.worker.example](../.env.worker.example). The command generates a credential key and invite code when creating `.env`. It preserves existing files. For hosted services, set the corresponding variables directly on each service.

| Service | Variable | Value |
| --- | --- | --- |
| Both | `DATABASE_URL` | Connection string for a dedicated PostgreSQL database. Use a direct or session-pooled connection. |
| Both | `CREDENTIAL_KEY` | Same stable 64-character hex key on both services. Changing it affects stored logins and session ownership. |
| Web | `PUBLIC_ORIGIN` | Exact HTTPS origin without a trailing slash. The local example uses `http://127.0.0.1:3001`. |
| Web | `INVITE_CODES` | Comma-separated random codes of 20–512 characters each. Use a different code per person. Anyone sharing a code shares sessions. |
| Web | `PORT` | Use Railway’s assigned port or the local example’s port 3001. |
| Worker | `TRIAL_PROJECT_ID`, `TRIAL_ENVIRONMENT_ID` | UUIDs of the dedicated trial project and its environment. |
| Worker | `TRIAL_TOKEN_TYPE`, `TRIAL_TOKEN` | Token type `project` or `workspace` and the corresponding secret. |
| Worker | `ALLOW_LIVE_TRIALS` | Set to `true` only after checking scope, permissions, costs and the cleanup procedure. |

Use PostgreSQL 14 or later for [`CREATE OR REPLACE TRIGGER`](https://www.postgresql.org/docs/14/sql-createtrigger.html). Both services initialize the tables, trigger function and event trigger at startup. Use the same schema owner for both. Each web replica needs one persistent [`LISTEN`](https://www.postgresql.org/docs/current/sql-listen.html) connection in addition to its pool of up to six connections. [Transaction pooling](https://www.pgbouncer.org/features.html) cannot maintain this subscription or the worker’s session advisory lock. The worker uses one dedicated connection for jobs and a separate pool for inventory checks.

Keep worker secrets out of the web service, client bundle, Git and screenshots. The catalog is the sole source of image pins. If you previously set per-app image variables in Railway, you can remove them after deploying this revision.

## 4. Verify one live trial

**This command creates a real service.** Run it explicitly from a configured machine with access to the database, an empty queue and the normal worker stopped. Check available quota first.

```sh
pnpm spike --one-live-flatnotes
```

The command requests at most one Flatnotes service, checks deployment count and HTTPS readiness, verifies anonymous denial, signs in and edits a seeded note. It attempts cleanup even after a failure. Leave it running until it reports the result. If interrupted, start the worker using the original scope and [check inventory](operations.md) before repeating.

Before granting access, also verify that the token can read the creation marker, that edits survive refresh, and that manual destruction and browser-closed expiry remove the service. Check every image you intend to offer. Local tests and schema validation cannot establish live marker visibility, resource limits or routing behavior.

## 5. Start the platform

Deploy the root [Dockerfile](../Dockerfile) twice from the same revision in the platform project.

| Service | Start command | Runtime settings |
| --- | --- | --- |
| Web | `node --import tsx src/server.ts` (default) | Generate the public domain, set the matching origin and configure an HTTP health check at `/healthz`. |
| Worker | `node --import tsx src/worker.ts` | Keep one replica running continuously. Leave the public domain and HTTP health check unset. |

Stop the previous worker before starting its replacement. When upgrading from per-job leases, let any running cleanup or spike commands finish before starting the new worker. Older workers do not take the database-wide lock. Existing databases can retain the unused `jobs.lease` and `jobs.until` columns. No data migration is required.

The worker emits [cleanup diagnostics](operations.md#diagnose-a-failed-removal) in its JSON logs. Deploying a new worker leaves sessions awaiting operator review in place. Review those sessions before retrying cleanup.

To run the platform locally against Railway, run `pnpm build && pnpm web` in one terminal and `pnpm worker` in another. Open the configured `PUBLIC_ORIGIN` and sign in with an invite code.

Restart both processes when updating their shared configuration. Before switching trial projects, stop admitting launches and drain all active trials using the original worker. Check [reconciliation and cleanup](operations.md) for outstanding resources.
