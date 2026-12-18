# Trybox

Trybox lets you try self-hosted apps without installing them. Pick Flatnotes, PocketBase, Vikunja or Grafana to launch a fresh instance on Railway with sample data and a temporary login.

You can reopen the trial from **My sessions** for 30 minutes after it’s ready. The worker removes it when time runs out, even if you’ve closed the browser.

![Trybox catalog with previews of all four apps](docs/catalog.png)

## Run locally

Use **Node.js 24** and **pnpm 10.28.0**. Live trials also require PostgreSQL 14+ and a dedicated Railway project with exactly one environment. Keep the database outside that project.

**Live trials can incur charges.** To run the tests without Railway or PostgreSQL setup, skip to [Development](#development).

### 1. Install and configure

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm setup:env
```

The setup command creates two private files and preserves existing ones. Fill in the following values.

| File | What to set |
| --- | --- |
| [`.env`](.env.example) | Set `DATABASE_URL` to your PostgreSQL connection string. Keep the generated `CREDENTIAL_KEY` and `INVITE_CODES`. |
| [`.env.worker`](.env.worker.example) | Set `TRIAL_PROJECT_ID` and `TRIAL_ENVIRONMENT_ID` to the trial project and environment UUIDs. Set `TRIAL_TOKEN` to a project token scoped to that environment. Leave `TRIAL_TOKEN_TYPE=project`. |

Verify the token can create, inspect and remove trial services. Keep it in `.env.worker` only. When you’re ready to run live trials, set `ALLOW_LIVE_TRIALS=true` there.

### 2. Start the web server and worker

Build and start the web server in one terminal.

```sh
pnpm build && pnpm web
```

In a second terminal, check image access and start the worker.

```sh
pnpm check:images && pnpm worker
```

Open [http://127.0.0.1:3001](http://127.0.0.1:3001), enter an invite code from `.env` and choose **Try Flatnotes**. Copy the temporary login and select **Open app**. When you’re done, choose **Destroy** and keep the worker running until cleanup finishes.

Trial services share a private network. Use trusted invitees and fictional data.

## Development

After `pnpm install --frozen-lockfile`, run the checks below with a temporary database and a fake provider. No environment files are required.

```sh
pnpm typecheck
pnpm test
```

Run `pnpm e2e` for browser tests or `pnpm test:templates` for template checks. To test a real app locally with Docker, see [Trial images](templates/README.md).

[Architecture](docs/architecture.md) · [Deploy on Railway](docs/deployment.md) · [Troubleshoot cleanup](docs/operations.md)
