# How Trybox runs a trial

[Back to Trybox](../README.md) · [Deploy](deployment.md) · [Operate](operations.md) · [Editable whiteboard](trybox-system-design.excalidraw)

The browser can close immediately after a launch request. PostgreSQL holds the work, and the worker keeps running until the app is ready or cleanup takes over.

## System overview

```mermaid
flowchart TB
    user["Browser"]
    subgraph platform["Platform project"]
        api["Web app and Hono API"]
        db[("PostgreSQL")]
        worker["Node.js worker"]
        api <-->|Sessions and events| db
        worker <-->|Jobs and results| db
    end
    railway["Railway GraphQL API"]
    app["Trial project<br/>One service per session"]
    user <-->|REST and progress events| api
    worker -->|Provision and remove| railway
    railway --> app
    worker -.->|HTTPS readiness| app
    user -->|Open app over HTTPS| app
    classDef client fill:#ede6ff,stroke:#8360c3,color:#241841
    classDef service fill:#dcf7ed,stroke:#289870,color:#0f4034
    classDef storage fill:#deeaff,stroke:#5481c5,color:#172f52
    class user,api client
    class worker,app service
    class db,railway storage
```

Only the worker holds the Railway token. The [API](../src/api.ts) checks the signed owner cookie on every session route, including the server-sent event stream. Each invite code identifies one owner. The browser opens the trial domain directly and uses a separate temporary login.

### Browser and API

The [browser client](../web/lib/client.ts) infers request and response types from the Hono routes. The [catalog endpoint](../src/catalog.ts) supplies display metadata, including the icon, theme and login field type. Image references and probe settings stay on the server.

The [store](../src/store.ts) saves the session, job and first event in one transaction. A repeat request with the same owner, app and idempotency key returns the original session. The [launch mutation](../web/features/sessions/mutations.ts) keeps the key in tab storage across refreshes when a response is lost.

TanStack Query holds the session list and individual session details separately. Leaving a detail page drops its cached login. [Sign-in and sign-out](../web/features/auth/queries.ts) tell other open tabs to reload their identity without passing any credentials between tabs.

### Progress events

The detail endpoint reads the session and its events in a single repeatable-read transaction. The [browser](../web/features/sessions/use-session-events.ts) opens an SSE stream with the last event ID in that snapshot as `after`. On reconnect, the browser’s `Last-Event-ID` header takes precedence. The [stream handler](../src/session-stream.ts) subscribes before replaying later events so a commit during replay schedules another read.

Each web process shares one [PostgreSQL listener](../src/notifications.ts) across its SSE streams. The [event trigger](../src/db.ts) sends only the session ID on `trybox_events` when an insert commits. Only streams for that session wake up. Concurrent notifications can share a read.

Idle streams send a keepalive every ten seconds without querying PostgreSQL. The API closes streams after a minute so reconnects check ownership again. If the database listener reconnects, it registers `LISTEN` first and then wakes every active stream to catch up from its own cursor.

The [session view](../web/features/sessions/session-state.ts) applies new events in order and ignores duplicates. The browser requests a fresh snapshot for temporary credentials or failure details. It disables periodic detail requests while the stream and query are healthy. A 15-second refresh covers disconnected streams, read errors and sessions awaiting cleanup recovery. The catalog and My sessions refresh their shared list every 20 seconds while visible.

## Session lifecycle

```mermaid
stateDiagram-v2
    [*] --> Queued
    Queued --> Launching: Worker claims the job
    Queued --> Removing: Cancel or queue timeout
    Launching --> Ready: HTTPS probe passes
    Launching --> Removing: Cancel, failure or timeout
    Ready --> Unavailable: Health check fails
    Unavailable --> Ready: Health recovers
    Ready --> Removing: Destroy or expire
    Unavailable --> Removing: Destroy or expire
    Removing --> Closed: No resources remain
    Removing --> Unverified: Cleanup fails
    Unverified --> Removing: Scheduled or operator retry
    Unverified --> Closed: Operator confirms absence
    Closed --> Removing: Late evidence or verified reappearance
```

The diagram groups the four launch phases together. One [worker loop](../src/loop.ts) executes one saved step at a time. Up to two launches can be in progress. While one waits for its next deployment poll, the worker can advance another session. Cleanup takes priority among due jobs.

The [worker connection](../src/db.ts) holds a PostgreSQL advisory lock for its lifetime. A second worker cannot start until that connection closes. Inventory checks use a separate pool so they can run during provisioning.

Each [step](../src/execution.ts) records intent and increments the session version before calling Railway outside the transaction. The worker advances the job only if the version still matches. A cancellation changes the version immediately. After a crash, the replacement worker can resume a due step as soon as PostgreSQL releases the connection lock.

### Provisioning

The worker saves the image digest from the [template catalog](../src/templates.json) when it first claims a launch. Before attaching the image, it checks that the saved reference still matches the catalog. If the pin changed during provisioning, the worker stops the launch and cleans up the temporary service.

1. **Creating.** Verify the image digest, project and environment. Check that the random service name is free. Create a service with a unique marker and save its ID.
2. **Configuring.** Request resource limits, try to assign a domain and send the temporary login with deployment suppressed.
3. **Deploying.** Attach the pinned image. Inspect for an automatic deployment before triggering one. Poll the recorded deployment ID.
4. **Checking.** Assign the domain if it was deferred. Probe the app using its [template-specific check](../src/templates.json). Start the trial clock only after that check passes.

Each [operation](../src/operations.ts) returns a result tagged with the saved step. The [provisioning function](../src/lifecycle/provision.ts) chooses the next step. For example, `inspect` advances to `poll` when it finds a deployment, or to `trigger` after two retries without one.

### Cleanup and recovery

Destroy, cancellation, expiry and launch failure change the desired state to `destroyed`, clear the stored login and queue [cleanup](../src/lifecycle/cleanup.ts). The worker locates the service, removes its domain and service, then checks inventory again. The final phase preserves the original outcome of `destroyed`, `expired` or `failed`.

- **Lost response.** A create or deploy that may have reached Railway switches to lookup. Without a saved ID, the service must match both its exact name and the random marker sent at creation. When an ID is known, every receipt must agree with it.
- **Cancellation during creation.** A late service ID is saved as a receipt. The stale worker cannot mark the session ready. Conflicting IDs invalidate pending work and require review.
- **Worker restart.** The next worker resumes persisted jobs. [Reconciliation](../src/reconcile.ts) checks inventory and health at startup and every five minutes. A failed management read leaves the last health observation intact. A recovered app keeps its original expiry.

Unverified cleanup still occupies a slot. See [operator recovery](operations.md) for timeouts, ownership conflicts and missing services.

## Testing the boundaries

The [Playwright servers](../tests/browser-server.ts) run the API and worker with a [temporary PGlite database](../tests/database.ts) and a [fake provider](../tests/fake.ts). Each browser signs in with an invite. Tests check the assigned HTTPS URL and intercept navigation before it leaves the browser. [Container tests](../templates/README.md#test-an-image) verify the seeded apps separately. The production image includes neither the test servers nor the test database.

## Edit the diagram

To edit the [whiteboard](trybox-system-design.excalidraw), open it in VS Code with the Excalidraw Editor extension or import it into Excalidraw. It shows the platform, trial project and the main launch and cleanup steps.
