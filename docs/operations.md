# Troubleshoot a trial

[Trybox](../README.md) · [Deployment](deployment.md) · [Session lifecycle](architecture.md#session-lifecycle)

## Diagnose a failed removal

Copy the UUID from `/sessions/<uuid>`. Search the worker’s Railway **Deploy Logs** with `@sessionId="SESSION_UUID"`. To include older deployments, use `logs{@sessionId="SESSION_UUID"}` in **Observability**.

Find the last `trial.step` with `@outcome="fail"` and check preceding retries. Filtering by `level=error` hides retries and failures logged by older workers.

- **`step`** shows where cleanup stopped. `locate` checks ownership, `remove` deletes the domain and service, and `verify` checks inventory.
- **`operation`** identifies the Railway call. Check `errorSource`, `httpStatus` and `graphqlCode` when present. HTTP 200 can still carry a GraphQL error.
- **`errorKind`** distinguishes temporary errors (`retry`), timeouts (`deadline`), permission issues (`denied`), ownership conflicts (`conflict`), invalid responses or requests (`invalid`) and unexpected exceptions (`unexpected`).

## Recover a failed cleanup

A failed cleanup still occupies a slot. The worker retries temporary failures within a three-minute window. A timeout can schedule two more windows after five and ten minutes. Check `next_retry` before intervening.

Run these read-only queries in the **platform database**.

```sql
SELECT id, state->>'projectId' AS project,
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

Compare the project, environment, exact name and all recorded service IDs with Railway inventory. Stop if they conflict. A name or quarantine entry alone cannot prove ownership. A denied request or HTTP 404 on the trial URL cannot prove deletion.

### Retry a verified session

Resolve access issues first. With the original worker configuration, replace `SESSION_UUID` and run the command below. It rechecks ownership and **can delete the verified service**. Never delete by name prefix.

```sh
pnpm retry:cleanup SESSION_UUID
```

### Confirm an absent creation

Use this only for a recorded creation attempt with no service ID. Independently verify that no service exists and no creation is still pending. A single empty lookup is insufficient.

```sh
pnpm retry:cleanup SESSION_UUID --confirm-absent
```

The [confirmation check](../src/reconcile.ts) requires a complete inventory with all services accounted for. It rechecks receipts and the session version, then records the decision and releases the slot without deleting anything.
