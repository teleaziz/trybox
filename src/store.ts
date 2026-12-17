import { randomBytes, randomUUID } from "node:crypto";
import { and, eq, gt, sql, desc, asc, lte } from "drizzle-orm";
import type { TemplateId, Phase, Session, SessionEvent } from "./contracts";
import { releasedPhases } from "./contracts";
import { specs } from "./catalog";
import type { Vault } from "./crypto";
import {
  sessions,
  events,
  jobs,
  receipts,
  quarantine,
  type DB,
  type State,
  type Row,
  type Job,
  type Step,
} from "./db";
import type { Done, Failure, Infrastructure, Next } from "./lifecycle/types";
import type { Target } from "./provider";

export class Problem extends Error {
  constructor(
    readonly status: 400 | 401 | 403 | 404 | 409 | 429,
    message: string,
  ) {
    super(message);
  }
}
export type Claim = { row: Row; job: Job; replay: boolean };
export type Decision =
  | (Next & { delay?: number })
  | { kind: "retry"; delay: number; unsent?: boolean }
  | (Failure & { timeout?: boolean; patch?: Infrastructure })
  | { kind: "ready"; duration: number }
  | Done;

const phases: Record<Step, Phase> = {
  resolve: "creating",
  create: "creating",
  limits: "configuring",
  domain: "configuring",
  variables: "configuring",
  attach: "deploying",
  inspect: "deploying",
  trigger: "deploying",
  poll: "deploying",
  lateDomain: "checking",
  probe: "checking",
  locate: "destroying",
  remove: "destroying",
  verify: "destroying",
};
const owned = (id: string, owner: string) =>
  and(eq(sessions.id, id), eq(sessions.owner, owner));
const iso = (time: number) => new Date(time).toISOString();
// Keep existing Railway sessions claimable without admitting legacy rows from other providers.
const railway = sql`state->>'mode'='railway'`;
const active = sql`${railway} and state->>'phase' not in ${releasedPhases}`;
const queueWindow = 600_000;
const launchWindow = 180_000;
const cleanupWindow = 180_000;
const recoveryDelays = [300_000, 600_000];
type Scope = Omit<Target, "name">;
function inScope(scope: Scope) {
  return sql`${railway} and state->>'projectId'=${scope.projectId}
    and state->>'environmentId'=${scope.environmentId}`;
}
function claimable(scope: Scope) {
  return sql`((${railway} and state->>'projectId' is null and state->>'environmentId' is null)
    or (${inScope(scope)}))`;
}

async function save(tx: DB, row: Row, now: number, message?: string) {
  const [updated] = await tx
    .update(sessions)
    .set({
      state: row.state,
      version: row.version + 1,
    })
    .where(and(eq(sessions.id, row.id), eq(sessions.version, row.version)))
    .returning();
  if (!updated) throw new Error("Concurrent write");
  if (message)
    await tx
      .insert(events)
      .values({ session: row.id, phase: row.state.phase, message, time: now });
  return updated;
}
async function queueCleanup(tx: DB, row: Row, now: number, message: string) {
  const s = row.state;
  s.phase = "destroying";
  s.desired = "destroyed";
  // First claim starts the window, even if the worker was offline at stop time.
  delete s.cleanupStartedAt;
  delete s.cleanupRetryAt;
  delete s.cleanupError;
  delete s.secret;
  const updated = await save(tx, row, now, message);
  // Keep the current lease until the outstanding operation returns or expires.
  await tx
    .insert(jobs)
    .values({ id: row.id, step: "locate", due: now })
    .onConflictDoUpdate({
      target: jobs.id,
      set: { step: "locate", due: now, attempts: 0 },
    });
  return updated;
}

async function stop(
  tx: DB,
  row: Row,
  now: number,
  outcome: NonNullable<State["outcome"]>,
  error?: string,
) {
  if (row.state.desired === "destroyed") return row;
  Object.assign(row.state, { outcome, error });
  return queueCleanup(
    tx,
    row,
    now,
    error ??
      (outcome === "expired"
        ? "Trial expired. Removing resources."
        : "Removal requested."),
  );
}

async function failedCleanup(tx: DB, id: string, scope: Scope) {
  const [row] = await tx
    .select()
    .from(sessions)
    .where(and(eq(sessions.id, id), inScope(scope)))
    .for("update");
  const s = row?.state;
  if (
    !s ||
    s.phase !== "cleanup_failed" ||
    s.desired !== "destroyed" ||
    !s.outcome ||
    (await tx.select({ id: jobs.id }).from(jobs).where(eq(jobs.id, id))).length
  )
    throw new Problem(409, "No matching failed cleanup available for review.");
  return row;
}

export class Store {
  constructor(
    readonly db: DB,
    readonly vault: Vault,
    readonly clock: () => number = Date.now,
  ) {}
  view(row: Row, detail = false): Session {
    const s = row.state;
    const visible =
      s.phase === "ready" &&
      s.expiresAt! > this.clock() &&
      s.desired === "running";
    return {
      id: row.id,
      templateId: s.templateId,
      phase: s.phase,
      createdAt: iso(s.createdAt),
      readyAt: s.readyAt ? iso(s.readyAt) : null,
      expiresAt: s.expiresAt ? iso(s.expiresAt) : null,
      credentials:
        detail && visible && s.secret
          ? this.vault.open(row.id, s.secret)
          : null,
      url: visible
        ? "https://" + s.domain!.hostname + specs[s.templateId].open
        : null,
      error: s.error ?? null,
      cleanupError: s.cleanupError ?? null,
    };
  }
  async launch(owner: string, templateId: TemplateId, request: string) {
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(747280)`);
      const [existing] = await tx
        .select()
        .from(sessions)
        .where(and(eq(sessions.owner, owner), eq(sessions.request, request)));
      if (existing) {
        if (existing.state.templateId !== templateId)
          throw new Problem(
            409,
            "This request was already used for another app.",
          );
        return existing;
      }
      const busy = await tx
        .select({ owner: sessions.owner })
        .from(sessions)
        .where(active);
      if (busy.length >= 6 || busy.filter((x) => x.owner === owner).length >= 2)
        throw new Problem(
          429,
          "Trial limit reached. Wait for a session to end or destroy one first.",
        );
      const now = this.clock(),
        id = randomUUID();
      const [row] = await tx
        .insert(sessions)
        .values({
          owner,
          id,
          request,
          state: {
            templateId,
            mode: "railway",
            name: "trybox-" + randomBytes(12).toString("hex"),
            phase: "queued",
            desired: "running",
            createdAt: now,
            deadline: now + queueWindow,
            secret: this.vault.issue(id, templateId),
          },
        })
        .returning();
      await tx.insert(jobs).values({ id, step: "resolve", due: now });
      await tx.insert(events).values({
        session: id,
        phase: "queued",
        message: "Launch queued.",
        time: now,
      });
      return row;
    });
  }
  async detail(owner: string, id: string) {
    // A worker transition between these reads must not pair an old login
    // with newer removal events.
    return this.db.transaction(
      async (tx) => {
        const row = await this.get(owner, id, tx);
        const events = await this.history(id, 0, tx);
        return { ...this.view(row, true), events };
      },
      { isolationLevel: "repeatable read", accessMode: "read only" },
    );
  }
  async get(owner: string, id: string, db: DB = this.db) {
    const [row] = await db.select().from(sessions).where(owned(id, owner));
    if (!row) throw new Problem(404, "Session not found.");
    return row;
  }
  async list(owner: string) {
    return (
      await this.db
        .select()
        .from(sessions)
        .where(eq(sessions.owner, owner))
        .orderBy(desc(sql`(state->>'createdAt')::bigint`))
    ).map((row) => this.view(row));
  }
  async history(
    id: string,
    after = 0,
    db: DB = this.db,
  ): Promise<SessionEvent[]> {
    return (
      await db
        .select()
        .from(events)
        .where(and(eq(events.session, id), gt(events.id, after)))
        .orderBy(asc(events.id))
    ).map(({ time, phase, message, id }) => ({
      id,
      phase,
      message,
      at: iso(time),
    }));
  }
  async destroy(owner: string, id: string) {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(sessions)
        .where(owned(id, owner))
        .for("update");
      if (!row) throw new Problem(404, "Session not found.");
      return stop(tx, row, this.clock(), "destroyed");
    });
  }
  async retryCleanup(id: string, scope: Scope) {
    return this.db.transaction(async (tx) => {
      const row = await failedCleanup(tx, id, scope);
      // locate validates persisted IDs, late receipts and the exact session name.
      await queueCleanup(
        tx,
        row,
        this.clock(),
        "Operator requested another cleanup check.",
      );
    });
  }

  // Worker-only. Called after an explicit operator acknowledgement and a fresh
  // complete inventory read. Recheck the version and late evidence under lock.
  async confirmAbsent(id: string, scope: Scope, version: number) {
    return this.db.transaction(async (tx) => {
      const row = await failedCleanup(tx, id, scope);
      const s = row.state;
      const late = await tx
        .select({ id: receipts.id })
        .from(receipts)
        .where(eq(receipts.session, id))
        .limit(1);
      if (
        row.version !== version ||
        !s.createAttempted ||
        s.serviceId ||
        s.domain ||
        s.deploymentId ||
        late.length
      )
        throw new Problem(
          409,
          "Cleanup evidence changed. Review the session again.",
        );
      s.phase = s.outcome!;
      s.confirmedAbsentAt = this.clock();
      delete s.cleanupRetryAt;
      delete s.cleanupError;
      await save(
        tx,
        row,
        s.confirmedAbsentAt,
        "Operator confirmed an unresolved creation was absent after inventory review.",
      );
    });
  }

  async reconciliationTargets(scope: Scope) {
    return this.db
      .select({
        id: sessions.id,
        version: sessions.version,
        state: sql<State>`state - 'secret'`,
      })
      .from(sessions)
      .where(inScope(scope));
  }

  async outsideScope(scope: Scope) {
    const [{ count }] = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(sessions)
      .where(and(active, sql`(${claimable(scope)}) is not true`));
    return count;
  }

  async observe(
    scope: Scope,
    id: string,
    version: number,
    observation: "ready" | "unavailable" | "reappeared",
  ) {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(sessions)
        .where(
          and(
            eq(sessions.id, id),
            eq(sessions.version, version),
            inScope(scope),
          ),
        )
        .for("update");
      if (!row) return false;
      const s = row.state,
        now = this.clock();
      if (observation === "reappeared") {
        if (
          s.desired !== "destroyed" ||
          !s.outcome ||
          s.phase !== s.outcome ||
          !s.serviceId ||
          !s.createAttempted
        )
          return false;
        if ((s.cleanupRecoveries ?? 0) >= recoveryDelays.length) {
          s.phase = "cleanup_failed";
          s.cleanupError =
            "Trial service still present. Operator review required.";
          await save(tx, row, now, s.cleanupError);
        } else {
          s.cleanupRecoveries = (s.cleanupRecoveries ?? 0) + 1;
          await queueCleanup(
            tx,
            row,
            now,
            "Previously removed service found. Rechecking ownership.",
          );
        }
        return true;
      }
      if (
        s.desired !== "running" ||
        !s.expiresAt ||
        s.expiresAt <= now ||
        !["ready", "unavailable"].includes(s.phase) ||
        s.phase === observation
      )
        return false;
      s.phase = observation;
      await save(
        tx,
        row,
        now,
        observation === "ready"
          ? "Trial available again."
          : "Trial unavailable. Checking the service.",
      );
      return true;
    });
  }

  async review(
    project: string,
    inventory: { id: string; name: string }[],
    environmentId?: string,
  ) {
    const rows = await this.db
      .select({ state: sessions.state })
      .from(sessions)
      .where(
        and(
          active,
          sql`state->>'projectId'=${project}`,
          environmentId
            ? sql`state->>'environmentId'=${environmentId}`
            : undefined,
        ),
      );
    const unmatched = inventory.filter(
      (resource) =>
        !rows.some(
          ({ state }) =>
            state.phase !== "cleanup_failed" &&
            state.name === resource.name &&
            state.serviceId === resource.id,
        ),
    );
    if (unmatched.length) {
      await this.db
        .insert(quarantine)
        .values(
          unmatched.map((resource) => ({
            project,
            service: resource.id,
            observed: this.clock(),
          })),
        )
        .onConflictDoNothing();
    }
    return unmatched.length;
  }
  async sweep(scope?: Scope) {
    const now = this.clock();
    await this.db.transaction(async (tx) => {
      const rows = await tx
        .select()
        .from(sessions)
        .where(
          and(
            active,
            scope ? claimable(scope) : undefined,
            sql`state->>'desired'='running'
        and coalesce((state->>'expiresAt')::bigint,(state->>'deadline')::bigint)<=${now}`,
          ),
        )
        .for("update", { skipLocked: true });
      for (const row of rows) {
        if (row.state.readyAt) await stop(tx, row, now, "expired");
        else
          await stop(
            tx,
            row,
            now,
            "failed",
            row.state.phase === "queued"
              ? "Launch queue timed out."
              : "Launch timed out.",
          );
      }
      if (!scope) return;
      const overdue = await tx
        .select()
        .from(sessions)
        .where(
          and(
            inScope(scope),
            sql`state->>'desired'='destroyed' and state->>'phase'='cleanup_failed'
          and (state->>'cleanupRetryAt')::bigint<=${now}`,
          ),
        )
        .for("update", { skipLocked: true });
      for (const row of overdue) {
        const s = row.state;
        if (!s.outcome || (s.cleanupRecoveries ?? 0) >= recoveryDelays.length)
          continue;
        s.cleanupRecoveries = (s.cleanupRecoveries ?? 0) + 1;
        await queueCleanup(
          tx,
          row,
          now,
          "Resuming timed-out cleanup with a fresh ownership check.",
        );
      }
    });
  }
  async claim(
    scope: Omit<Target, "name">,
    images: Partial<Record<TemplateId, string>>,
    only?: string,
  ): Promise<Claim | undefined> {
    return this.db.transaction(async (tx) => {
      const now = this.clock();
      // Serialize admission only. Already-started launches hold both slots across polls.
      await tx.execute(sql`select pg_advisory_xact_lock(747281)`);
      const [{ count }] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(sessions)
        .where(
          and(
            claimable(scope),
            sql`state->>'desired'='running' and state->>'phase' not in ('queued','ready','unavailable')`,
          ),
        );
      const [item] = await tx
        .select({ row: sessions, job: jobs })
        .from(sessions)
        .innerJoin(jobs, eq(sessions.id, jobs.id))
        .where(
          and(
            lte(jobs.until, now),
            lte(jobs.due, now),
            only ? eq(jobs.id, only) : undefined,
            count >= 2 ? sql`state->>'phase'<>'queued'` : undefined,
            claimable(scope),
          ),
        )
        .orderBy(
          sql`case when state->>'desired'='destroyed' then 0 else 1 end`,
          asc(jobs.due),
        )
        .limit(1)
        .for("update", { skipLocked: true });
      if (!item) return;
      const { row, job } = item,
        s = row.state;
      const started = s.phase === "queued";
      if (started) {
        if (now >= s.deadline) {
          await stop(tx, row, now, "failed", "Launch queue timed out.");
          return;
        }
        s.deadline = now + launchWindow;
      }
      s.projectId ??= scope.projectId;
      s.environmentId ??= scope.environmentId;
      s.image ??= images[s.templateId];
      if (s.desired === "destroyed" && s.cleanupStartedAt === undefined) {
        s.cleanupStartedAt = now;
        s.deadline = now + cleanupWindow;
      }
      // A restart with a persisted create/trigger intent must only reconcile, never issue it twice.
      const replay =
        job.step === "create"
          ? !!s.createAttempted
          : job.step === "trigger"
            ? !!s.triggerAttempted
            : false;
      if (job.step === "create" && !replay && now < s.deadline) {
        s.createAttempted = true;
        s.creationMarker = randomUUID();
      }
      if (job.step === "trigger") s.triggerAttempted = true;
      s.phase = phases[job.step];
      const updated = await save(
        tx,
        row,
        now,
        started ? "Checking the trial environment." : undefined,
      );
      const [leased] = await tx
        .update(jobs)
        .set({ lease: randomUUID(), until: now + 60_000 })
        .where(eq(jobs.id, row.id))
        .returning();
      return { row: updated, job: leased, replay };
    });
  }
  // Recheck the lease and receipts before using a saved ID, including jobs
  // queued by a previous worker. No database lock spans a provider request.
  async canUseService({ row, job }: Claim) {
    const [current] = await this.db
      .select({ id: sessions.id })
      .from(sessions)
      .innerJoin(jobs, eq(jobs.id, sessions.id))
      .where(
        and(
          eq(sessions.id, row.id),
          eq(sessions.version, row.version),
          eq(jobs.lease, job.lease!),
          gt(jobs.until, this.clock()),
          sql`not exists (select 1 from receipts where session = ${row.id}
          and result->>'serviceId' <> ${row.state.serviceId})`,
        ),
      );
    return !!current;
  }
  async commit({ row, job, replay }: Claim, decision: Decision) {
    return this.db.transaction(async (tx) => {
      const [current] = await tx
        .select()
        .from(sessions)
        .where(eq(sessions.id, row.id))
        .for("update");
      const [pending] = await tx
        .select()
        .from(jobs)
        .where(eq(jobs.id, row.id))
        .for("update");
      const now = this.clock();
      const same = pending && pending.lease === job.lease;
      const s = current.state;
      const release = { lease: null, until: 0 };
      const patch =
        decision.kind === "next" || decision.kind === "fail"
          ? decision.patch
          : undefined;
      if (!same || pending.until <= now || current.version !== row.version) {
        // Stop preserves the outstanding lease. Only its original writer can
        // prove the cancelled create never left this process.
        if (
          same &&
          !replay &&
          job.step === "create" &&
          pending.step === "locate" &&
          s.desired === "destroyed" &&
          !s.serviceId &&
          decision.kind === "retry" &&
          decision.unsent
        ) {
          delete s.createAttempted;
          delete s.creationMarker;
          await save(tx, current, now);
        }
        // Keep late evidence separate from versioned state. Only a fresh lease can act on it.
        if (patch && (patch.serviceId || patch.domain || patch.deploymentId)) {
          await tx.insert(receipts).values({ session: row.id, result: patch });
          const conflicting =
            patch.serviceId && s.serviceId && patch.serviceId !== s.serviceId;
          if (conflicting && s.desired === "running") {
            await stop(
              tx,
              current,
              now,
              "failed",
              "Conflicting service IDs. Operator review required.",
            );
          } else if (
            (!pending || conflicting) &&
            s.desired === "destroyed" &&
            s.phase !== "cleanup_failed"
          ) {
            await queueCleanup(
              tx,
              current,
              now,
              "Late provider result received. Rechecking cleanup.",
            );
          } else if (patch.serviceId && !s.serviceId) {
            // Invalidate any lookup that started before this ID was recorded.
            await save(tx, current, now);
          }
        }
        if (same) await tx.update(jobs).set(release).where(eq(jobs.id, row.id));
        return;
      }
      const drop = () => tx.delete(jobs).where(eq(jobs.id, row.id));
      // An explicit rejection cannot authorize adoption of a same-named service.
      if (
        job.step === "create" &&
        !replay &&
        decision.kind === "fail" &&
        !decision.timeout
      )
        delete s.creationMarker;
      if (patch) Object.assign(s, patch);
      if (decision.kind === "done" && decision.serviceId)
        s.serviceId ??= decision.serviceId;
      const unsent =
        decision.kind === "retry" &&
        decision.unsent &&
        !replay &&
        (job.step === "trigger" || (job.step === "create" && !s.serviceId));
      if (unsent && job.step === "create") {
        delete s.createAttempted;
        delete s.creationMarker;
      }
      if (unsent && job.step === "trigger") delete s.triggerAttempted;
      if (now >= s.deadline && (decision.kind !== "fail" || decision.timeout))
        decision = {
          kind: "fail",
          timeout: true,
          message:
            s.desired === "running"
              ? "Launch timed out."
              : "Deletion could not be verified before the deadline.",
        };
      switch (decision.kind) {
        case "next":
          s.phase = phases[decision.step];
          await save(tx, current, now, decision.message);
          await tx
            .update(jobs)
            .set({
              ...release,
              step: decision.step,
              attempts: 0,
              due: now + (decision.delay ?? 0),
            })
            .where(eq(jobs.id, row.id));
          break;
        case "retry":
          if (unsent) await save(tx, current, now);
          await tx
            .update(jobs)
            .set({
              ...release,
              attempts: pending.attempts + 1,
              due: Math.min(s.deadline, now + decision.delay),
            })
            .where(eq(jobs.id, row.id));
          break;
        case "fail":
          await drop();
          if (s.desired === "running")
            await stop(tx, current, now, "failed", decision.message);
          else {
            s.phase = "cleanup_failed";
            s.cleanupError = decision.message;
            const delay = recoveryDelays[s.cleanupRecoveries ?? 0];
            if (decision.timeout && delay !== undefined) {
              s.cleanupRetryAt = now + delay;
              s.cleanupError =
                "Removal unverified. An automatic retry is scheduled.";
            }
            await save(tx, current, now, s.cleanupError);
          }
          break;
        case "ready":
          s.phase = "ready";
          s.readyAt = now;
          s.expiresAt = now + decision.duration;
          await save(tx, current, now, "App is ready. Trial started.");
          await drop();
          break;
        case "done":
          s.phase = s.outcome!;
          await save(
            tx,
            current,
            now,
            "Cleanup complete. No trial service remains.",
          );
          await drop();
      }
    });
  }
  async late(id: string) {
    return (
      await this.db
        .select()
        .from(receipts)
        .where(eq(receipts.session, id))
        .orderBy(asc(receipts.id))
    ).map((r) => r.result);
  }
}
