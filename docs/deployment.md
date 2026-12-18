# Deploy Trybox on Railway

## 1. Create two projects

- **Platform** hosts PostgreSQL 14+, the web app and the worker.
- **Trials** hosts one temporary service per session. Use exactly one environment. Create a project token scoped to that environment with permission to create, inspect and delete services.

Trial apps share a private network. Use trusted invitees and fictional data. Keep the platform database and management credentials out of trial services.

## 2. Configure the web app and worker

In **Platform**, create two services from the same commit using the root [Dockerfile](../Dockerfile).

| Service | Start command | Settings |
| --- | --- | --- |
| Web | Use the Dockerfile default | Generate a public domain. Set the health check to `/healthz`. |
| Worker | `node --import tsx src/worker.ts` | Leave the public domain and HTTP health check unset. |

Keep one worker running per database. Stop the existing worker before starting its replacement.

## 3. Set environment variables

Set these in each service’s **Variables** tab. Run `pnpm setup:env` locally to generate a credential key and invite code if you need them.

| Service | Variable | Value |
| --- | --- | --- |
| Both | `DATABASE_URL` | Same internal PostgreSQL URL. Use a direct or session-pooled connection. |
| Both | `CREDENTIAL_KEY` | Same stable 64-character hex key. |
| Web | `PUBLIC_ORIGIN` | Exact HTTPS address of the web app, without a trailing slash. |
| Web | `INVITE_CODES` | Comma-separated random codes, 20–512 characters each. Use one per person. |
| Web | `PORT` | Leave Railway’s assigned port in place. |
| Worker | `TRIAL_PROJECT_ID`, `TRIAL_ENVIRONMENT_ID` | UUIDs from **Trials**. |
| Worker | `TRIAL_TOKEN_TYPE`, `TRIAL_TOKEN` | Set the type to `project` and paste the trial token into `TRIAL_TOKEN`. |
| Worker | `ALLOW_LIVE_TRIALS` | Set to `true` once you’ve checked the project, permissions and costs. |

Deploy the staged changes. When you change invite codes, redeploy the web service.

## 4. Verify one live trial

**Live trials can incur charges.** Check your Railway quota and run `pnpm check:images` locally to verify image access.

1. Sign in with one invite code and choose **Try Flatnotes**.
2. Open the app, edit a note and refresh to verify the edit persists.
3. Choose **Destroy** and confirm the service disappears from **Trials**.

Before switching trial projects, let the original worker finish cleaning up all sessions.

### Failed cleanup

Filter the worker’s deploy logs by `@sessionId="SESSION_UUID"`. Check permissions and verify the project, environment, exact service name and ID against the session record. If they conflict, stop. Running `pnpm retry:cleanup SESSION_UUID` with the original worker configuration rechecks ownership and can delete the verified service.
