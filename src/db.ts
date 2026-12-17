import { sql } from "drizzle-orm";
import {
  pgTable,
  text,
  bigint,
  serial,
  integer,
  jsonb,
  type PgDatabase,
  type PgQueryResultHKT,
} from "drizzle-orm/pg-core";
import { drizzle as postgres } from "drizzle-orm/node-postgres";
import pg from "pg";
import type { Phase, TemplateId } from "./contracts";
import type { Domain } from "./provider";

export const provisionSteps = [
  "resolve",
  "create",
  "limits",
  "domain",
  "variables",
  "attach",
  "inspect",
  "trigger",
  "poll",
  "lateDomain",
  "probe",
] as const;
export const cleanupSteps = ["locate", "remove", "verify"] as const;
export type Step =
  (typeof provisionSteps)[number] | (typeof cleanupSteps)[number];
export interface State {
  templateId: TemplateId;
  mode: "railway";
  phase: Phase;
  desired: "running" | "destroyed";
  outcome?: "expired" | "destroyed" | "failed";
  createdAt: number;
  deadline: number;
  readyAt?: number;
  expiresAt?: number;
  secret?: string;
  error?: string;
  cleanupError?: string;
  cleanupStartedAt?: number;
  cleanupRetryAt?: number;
  cleanupRecoveries?: number;
  confirmedAbsentAt?: number;
  name: string;
  projectId?: string;
  environmentId?: string;
  createAttempted?: boolean;
  creationMarker?: string;
  serviceId?: string;
  domain?: Domain;
  deploymentId?: string;
  triggerAttempted?: boolean;
  image?: string;
}
const ms = (name: string) => bigint(name, { mode: "number" });
export const sessions = pgTable("sessions", {
  id: text().primaryKey(),
  owner: text().notNull(),
  request: text().notNull(),
  version: integer().notNull().default(0),
  state: jsonb().$type<State>().notNull(),
});
export const jobs = pgTable("jobs", {
  id: text().primaryKey(),
  step: text().$type<Step>().notNull(),
  due: ms("due").notNull(),
  attempts: integer().notNull().default(0),
});
export const events = pgTable("events", {
  id: serial().primaryKey(),
  session: text().notNull(),
  phase: text().$type<Phase>().notNull(),
  message: text().notNull(),
  time: ms("time").notNull(),
});
export const receipts = pgTable("receipts", {
  id: serial().primaryKey(),
  session: text().notNull(),
  result: jsonb()
    .$type<Partial<Pick<State, "serviceId" | "domain" | "deploymentId">>>()
    .notNull(),
});
export const quarantine = pgTable("quarantine", {
  project: text().notNull(),
  service: text().notNull(),
  observed: ms("observed").notNull(),
});
export type DB = PgDatabase<PgQueryResultHKT>;
export type Row = typeof sessions.$inferSelect;
export type Job = typeof jobs.$inferSelect;

export async function connect(url: string) {
  const pool = new pg.Pool({ connectionString: url, max: 6 });
  const db: DB = postgres(pool);
  await initialize(db);
  return { db, close: () => pool.end() };
}

// Run every job query on the connection holding the session lock. If it
// disconnects, the old runner cannot resume work through a pooled connection.
export async function openRunner(connectionString: string) {
  const client = new pg.Client({
    connectionString,
    application_name: "trybox-worker",
  });
  try {
    await client.connect();
    const { rows } = await client.query<{ acquired: boolean }>(
      "select pg_try_advisory_lock(747282) as acquired",
    );
    if (rows[0].acquired) {
      const db: DB = postgres(client);
      return { db, client };
    }
  } catch (error) {
    await client.end();
    throw error;
  }
  await client.end();
}

export async function initialize(db: DB) {
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(747279)`);
    await tx.execute(sql`create table if not exists sessions (
      id text primary key, owner text not null, request text not null, version int not null default 0,
      state jsonb not null, unique(owner, request))`);
    await tx.execute(sql`create table if not exists jobs (
      id text primary key references sessions, step text not null, due bigint not null, attempts int not null default 0)`);
    await tx.execute(sql`create table if not exists events (
      id serial primary key, session text not null references sessions, phase text not null, message text not null, time bigint not null)`);
    await tx.execute(
      sql`create index if not exists events_session on events(session,id)`,
    );
    // PostgreSQL delivers only committed inserts. Keep event details out of
    // the notification, including for workers running during a rolling deploy.
    await tx.execute(sql`create or replace function trybox_notify_event()
      returns trigger language plpgsql as $$
      begin
        perform pg_notify('trybox_events', NEW.session);
        return NEW;
      end;
      $$`);
    await tx.execute(sql`create or replace trigger trybox_event_insert
      after insert on events for each row execute function trybox_notify_event()`);
    await tx.execute(sql`create table if not exists quarantine (
      project text not null, service text not null, observed bigint not null, primary key(project,service))`);
    await tx.execute(sql`create table if not exists receipts (
      id serial primary key, session text not null references sessions, result jsonb not null)`);
    await tx.execute(
      sql`create index if not exists receipts_session on receipts(session)`,
    );
  });
}
