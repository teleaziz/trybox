# Operating Trybox

[Back to Trybox](../README.md) · [Deployment](deployment.md) · [Lifecycle](architecture.md#session-lifecycle)

## Limits and schedules

| Policy | Default |
| --- | --- |
| Session capacity | Two per owner, six total, including unverified cleanup |
| Launches in progress | Up to two, interleaved by one worker |
| Queue wait | Up to ten minutes |
| Launch deadline | Three minutes from the first provisioning claim |
| Trial duration | 30 minutes from the first successful readiness probe |
| Job execution | One step at a time per platform database |
| Live expiry sweep | Every 30 seconds |
| Inventory and health checks | At startup and every five minutes |
| Cleanup deadline | Three minutes from the first claim in each cleanup window |

These are Trybox policies. Railway quotas and actual startup times can differ. The worker requests 0.5 vCPU and 0.5 GB per trial replica. Verify effective limits for your account.

## Railway Observability

Open **Observability** in the platform environment running the worker. Use **Number** for totals and medians across the selected time range. These [RailQL queries](https://docs.railway.com/observability/railql/language-reference) use the worker's single-line JSON logs.

| Panel | Query |
| --- | --- |
| Successful launches by app | `logs{@event="trial.ready"} rollup count by @template` |
| Median time to ready by app (ms) | `logs{@event="trial.ready"} rollup histogram(@durationMs) by @template \| p50` |
| Median step duration (ms) | `logs{@event="trial.step"} rollup histogram(@durationMs) by @step \| p50` |

Filter with `logs{@sessionId="SESSION_UUID"}` to follow one trial. Each `trial.step` measures a single execution attempt, excluding queue time and waits between polls. The worker logs the outcome after the database transaction commits. A stale result cannot count as a launch.

`trial.ready` measures elapsed time from the launch request to first readiness, including queue time. `trial.finished` records the original outcome and lifetime through verified worker cleanup. A cleanup retry can close a reopened session again. Use the database event history for an authoritative record.

### Diagnose a failed removal

Copy the UUID from `/sessions/<uuid>`. In **Deploy Logs**, use `@sessionId="SESSION_UUID"` to see the full sequence in that deployment. If the worker restarted or redeployed, use `logs{@sessionId="SESSION_UUID"}` in **Observability** across the incident time range.

Add `@outcome="fail"` to isolate failures. The worker emits committed step failures at `level=error`. Filtering by severity alone hides retries and failures from older workers that logged every outcome at info level.

Read the last failed `trial.step` and any preceding retries. The step identifies where cleanup stopped. `locate` checks ownership, `remove` requests deletion and `verify` checks inventory for absence. For a failed Railway request, `operation` identifies the specific call, such as `Inventory`, `Instance`, `RemoveDomain` or `RemoveService`.

| `errorKind` | What to check |
| --- | --- |
| `retry` | A temporary failure triggered backoff. Check `errorSource` and `httpStatus` for rate limits, transport problems or an unconfirmed mutation. |
| `deadline` | The window expired. Check earlier retries and the session’s `cleanupRetryAt`. |
| `denied` | Check token permissions and project/environment binding. |
| `conflict` | Compare the service identity and late receipts with inventory before acting. |
| `invalid` | Check the operation and response category. HTTP 200 can still contain a GraphQL rejection. `graphqlCode` is present only for recognized codes. |
| `unexpected` | The worker caught an unclassified exception. Investigate the step in the deployed worker revision. |

The worker omits exception text, provider messages, request variables and raw responses. Earlier logs cannot recover details discarded before this logging was deployed.

Before repeating a removal, the worker looks up the exact service again. If it is already absent, cleanup finishes without another delete. A failed lookup cannot confirm absence. Permission denials, identity conflicts, invalid requests and unexpected exceptions stop cleanup for [operator review](#recover-a-failed-cleanup).

## Troubleshoot delayed progress

If startup reports an existing worker, check the active deployment and any running cleanup or live trial command. Only one connection can hold the worker advisory lock. A disconnected worker exits. Restart it after connectivity recovers to resume due jobs.

If the web log shows `Session event listener disconnected`, check PostgreSQL connectivity, available connections and the [pooling mode](deployment.md#3-configure-the-services). Expect one `trybox-events` session per running web process in `pg_stat_activity`. An idle listener is normal. The web process retries after one second and backs off to 30 seconds for repeated connection failures. On reconnect, it reads missed events for open streams.

The browser can stay connected to the web process during a database listener outage. Reload the session page for a fresh snapshot if ordinary database reads still work. If the browser loses the event stream, it refreshes active session details every 15 seconds until the stream reconnects. A session in `cleanup_failed` also refreshes every 15 seconds to pick up recovery attempts.

## Read the worker report

A nonzero [reconciliation report](../src/reconcile.ts) points to sessions or services that need attention.

| Field | What to check |
| --- | --- |
| `outsideScope` | Active sessions belong to another project or environment. Restore the original worker configuration to finish them. |
| `unmatched` | Inventory contains services that could not be matched to active sessions. Inspect quarantine records before acting. |
| `needsReview` | A cleanup failed with no automatic retry scheduled. Check ownership and permissions. |
| `unavailable` | A running trial failed an identity, deployment or HTTPS check. Access is hidden until recovery. Expiry stays unchanged. |
| `reopened` | A previously removed service reappeared. Inspect the new cleanup attempt or review state. |
| `errors` | A management read failed during a health check. Check token access and provider availability. |

The worker reports a separate inventory error if the initial inventory request fails. A failed read never confirms deletion.

## Recover a failed cleanup

A session in `cleanup_failed` still occupies a slot. Timeouts can schedule a new cleanup window after five minutes, then another after ten minutes. The two-window allowance also covers reappearing services. Permission denials, conflicting IDs and exhausted retries require review.

### Inspect the evidence

Check the session, [late results](../src/store.ts) and quarantine records in the platform database. These queries omit encrypted credentials and invite codes.

```sql
SELECT id, state->>'phase' AS phase,
       state->>'projectId' AS project,
       state->>'environmentId' AS environment,
       state->>'name' AS expected_name,
       state->>'serviceId' AS service,
       state->>'cleanupError' AS cleanup_error,
       to_timestamp((state->>'cleanupRetryAt')::bigint / 1000.0) AS next_retry
FROM sessions
WHERE state->>'phase' IN ('cleanup_failed', 'destroying');

SELECT session, result->>'serviceId' AS late_service
FROM receipts WHERE result ? 'serviceId';

SELECT project, service, to_timestamp(observed / 1000.0) AS last_recorded
FROM quarantine;
```

Compare the project, environment, exact name and service IDs with Railway inventory. A matching name alone cannot establish ownership. Quarantine records never authorize deletion. A trial URL can return HTTP 404 while the service is still running because the worker removes the domain first.

### Retry a verified session

After resolving access and checking ownership, run this command with the worker configuration for the affected scope. Replace the placeholder with one session UUID.

```sh
pnpm retry:cleanup <session-uuid>
```

This queues a fresh ownership check and **can delete the verified service**. When the worker is running, the command follows its progress. Otherwise the command takes the worker lock and runs only this session’s cleanup. If evidence conflicts, keep the session under review. Never delete services by prefix.

### Confirm an absent creation

Use this only when a failed cleanup has a create intent without an ID. Independently verify that no creation is still outstanding and no service exists. A single empty inventory read cannot rule out a delayed write.

```sh
pnpm retry:cleanup <session-uuid> --confirm-absent
```

The [confirmation check](../src/reconcile.ts) requires a fresh complete inventory where every service belongs to another identified session. It rechecks the session version and receipts under lock, records the operator decision and releases the slot without issuing a delete. A late receipt can reopen cleanup.
