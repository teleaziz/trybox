# Trial images

[Back to Trybox](../README.md) · [Deployment](../docs/deployment.md) · [Template registry](../src/templates.json)

Each app image contains a launcher and editable sample data. All four run as UID 1000 and use ephemeral storage. Build the app images separately from the platform image. Run commands from the repository root with Docker BuildKit and Linux amd64 support.

## Test an image

```sh
pnpm template test flatnotes
pnpm template test pocketbase
pnpm template test vikunja
pnpm template test grafana
```

Each command builds the image and runs that exact image ID with generated credentials on an ephemeral loopback port. The [test runner](smoke.mjs) checks readiness, runs the app-specific smoke test and stops the container on exit. It needs no Railway token. For checks without Docker, run `pnpm test:templates`.

Append `--capture` to a test command to refresh `web/public/<id>.png`. Export `capture` from the smoke file with either `ready` text or an `afterLogin(page)` function. The runner uses Chrome on macOS when available or Playwright Chromium. Install Chromium with `pnpm exec playwright install chromium` if needed. Review the screenshot for account details before committing it.

## Add a template

```sh
pnpm template add my-app
pnpm template list
```

The scaffold adds an entry with `"image": null` to the registry and creates `templates/my-app/`. It refuses to overwrite existing files. Use lowercase letters, numbers and single hyphens. Keep IDs stable because existing sessions refer to them.

1. Set the name, description, port, open path and readiness probe in [src/templates.json](../src/templates.json). A probe requires HTTP 200 and a body check using `equals`, case-insensitive `contains`, or `jsonCode: 200`. Docker and the worker share the [same matcher](../src/catalog.ts).
2. Implement the Dockerfile and launcher. Pin the base image by digest, seed fictional data, run as a non-root user and require authentication before opening the public port. Restrict privileged routes. See [Flatnotes](flatnotes/Dockerfile) for a standalone image or the [shared board builds](boards/Dockerfile) for named Docker targets.
3. Replace the failing `smoke.mjs` stub. Test anonymous denial, login, a known record, an edit and readback. Verify restricted operations. The helper sends JSON requests under `/api/`. Pass the complete Authorization header value to `authorize`. See [Flatnotes](flatnotes/smoke.mjs) and [Grafana](boards/grafana.smoke.mjs).
4. Run `pnpm template test my-app`, `pnpm typecheck`, `pnpm test` and `pnpm e2e`. Each registered app gets a browser test for authentication, launch, the assigned URL and cleanup. The catalog displays its icon until a screenshot is available.

Optional [registry fields](../src/catalog.ts) include `login`, `icon` and `theme`. Every registered template appears in the catalog. Keep unfinished scaffolds out of deployments. A null image allows local development but blocks live launches for that app. The registry rejects custom commands, environment overrides, credentials, mutable tags and image names that do not match the app ID.

## Publish and deploy

Sign in to GHCR with Docker, set `GHCR_OWNER` to your account or organization and choose a fresh release tag. This command **pushes the tested image** after a successful build and smoke test.

```sh
pnpm template publish my-app v1
```

The CLI prints a proposed JSON entry with the pushed digest and checks anonymous access. You can also run [Build a trial image](../.github/workflows/trial-image.yml) in GitHub Actions. Enter the app ID and enable publishing to use the commit SHA as the tag. The workflow writes the proposed entry to the run summary.

1. Make the package publicly readable. If publication succeeded but anonymous verification failed, keep the printed digest and recheck access before pushing another build.
2. Copy the printed `image` value into the matching entry in [src/templates.json](../src/templates.json). It must have the form `ghcr.io/<owner>/trybox-my-app@sha256:<64 lowercase hex digits>`. Run `pnpm check:images my-app` to test that manifest or `pnpm check:images` for the whole registry.
3. Review and commit the catalog change. Deploy the same revision to web and worker. Verify HTTPS login, edit persistence and teardown in a [controlled trial](../docs/deployment.md#4-verify-one-live-trial).

## Runtime contract

The worker sends a random `TRYBOX_CREATION_ID` at service creation. Leave this recovery marker unchanged. It supplies `TRYBOX_USERNAME` and `TRYBOX_PASSWORD` before attaching the image. The username starts with `trial-` and includes 12 random hexadecimal characters. PocketBase adds `@example.com`. Never pass platform credentials to a trial.

| App | Container and readiness | Trial capabilities |
| --- | --- | --- |
| [Flatnotes](flatnotes/start.py) | Port 8080, `/` | Markdown notes in `/trial/notes`. Password authentication uses a fresh signing key on each restart. |
| [PocketBase](pocketbase/pb_hooks/guard.pb.js) | Port 8090, `/api/health` | A [migration](pocketbase/pb_migrations/1797200000_trial.js) creates the superuser and tasks collection. Middleware restricts the dashboard to task reads and edits, creation, login refresh and required metadata. |
| [Vikunja](boards/seed.ts) | Port 8080, `/_trybox/vikunja` | Six tasks on a Kanban board. Registration runs on loopback during setup and is disabled before public access. |
| [Grafana](boards/seed.ts) | Port 8080, `/_trybox/grafana` | An Editor account and a four-panel dashboard backed by TestData. The launcher keeps the admin password inside the container. |

Vikunja and Grafana share a [launcher](boards/start.ts) and [route policy](boards/policy.ts). Some visible controls return HTTP 403 by design. Recheck restricted operations, seeded paths and browser actions when updating releases. Trials share a network, so use fictional data and trusted invitees.
