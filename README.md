# Trybox

Trybox launches a fresh copy of a self-hosted app with sample data and a temporary login. Edit a note, move a task or change a dashboard. You can reopen the same session for **30 minutes** from the time the app is ready. Destroy it early or let the worker clean it up after expiry.

[Run locally](#run-locally) · [Architecture](docs/architecture.md) · [Deploy on Railway](docs/deployment.md) · [Add an app](templates/README.md#add-a-template)

![Trybox catalog showing Flatnotes, PocketBase, Vikunja and Grafana with sample workspaces](docs/catalog.png)

## Run locally

Trybox runs a web server and worker against PostgreSQL. **Launching an app creates a real Railway service and may incur charges**, even when Trybox runs on your machine. To work without a Railway account, use the [development checks](#development) or [test a container with Docker](templates/README.md#test-an-image).

Use Node.js 24 and pnpm 10.28.0. From the repository root, run

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm setup:env
```

Follow the [deployment guide](docs/deployment.md#1-separate-the-projects) to configure PostgreSQL and a dedicated Railway trial project. The setup command creates private `.env` and `.env.worker` files if missing. Keep the Railway token in the worker file.

The [template catalog](src/templates.json) already pins public images for all four apps. Run `pnpm check:images` to verify access before enabling the worker. You only need to [publish an image](templates/README.md#publish-and-deploy) when adding or changing an app.

Run these commands in separate terminals once the configuration is complete.

```sh
pnpm build && pnpm web
```

```sh
pnpm worker
```

Open [http://127.0.0.1:3001](http://127.0.0.1:3001) or your configured `PUBLIC_ORIGIN` and enter an invite code from `.env`. Choose **Try Flatnotes**, copy the temporary login and select **Open app**. Reopen the trial from **My sessions** or select **Destroy** to remove it. Keep the worker running until cleanup finishes.

## Apps

| App | What you can try |
| --- | --- |
| [Flatnotes](web/public/flatnotes.png) | Search engineering notes and edit a Markdown checklist. |
| [PocketBase](web/public/pocketbase.png) | Explore the tasks collection and update records in the dashboard. |
| [Vikunja](web/public/vikunja.png) | Move tasks across a product launch board. |
| [Grafana](web/public/grafana.png) | Compare checkout latency with errors during a traffic spike and edit a panel. |

The catalog previews come from the [seeded Docker images](templates/README.md). Run `pnpm template test flatnotes` with Docker to exercise a real container locally, including login and an edit.

**Use trusted invitees and fictional data.** Each session gets its own service, but trial services share a private network. Redeployment or deletion can erase edits.

## How it works

The React client gets session state and progress events from a Hono API. PostgreSQL stores the session, job and event history. A separate Node.js worker provisions each service, checks HTTPS readiness and handles expiry even after the browser closes.

See the [architecture and lifecycle diagrams](docs/architecture.md), [editable Excalidraw board](docs/trybox-system-design.excalidraw) and [cleanup guide](docs/operations.md).

## Development

Install dependencies with `pnpm install --frozen-lockfile`. The checks below run without a Railway token, a database server or environment files. Tests use a temporary database and a provider double. Browser tests exercise invite authentication and the complete Trybox lifecycle. The [Docker tests](templates/README.md#test-an-image) verify login and edits inside the real apps.

| Command | What it checks |
| --- | --- |
| `pnpm typecheck` | Strict TypeScript across the platform, tools and tests |
| `pnpm test` | Lifecycle, recovery, API and provider behavior with Vitest |
| `pnpm test:templates` | Template policies and seed logic with Node.js and Python 3 |
| `pnpm build` | Production web bundle |
| `pnpm e2e` | Browser flows against test servers on ports 3100–3102 |

Playwright uses Chrome on macOS when available. Otherwise install Chromium with `pnpm exec playwright install chromium`. These checks do not create Railway services. For a production image check with Postgres, see [local Docker verification](docs/deployment.md#test-the-platform-image-locally).
