import { randomBytes, randomUUID } from "node:crypto";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  it,
  vi,
} from "vitest";
import { sql } from "drizzle-orm";
import { api } from "../src/api";
import { vault } from "../src/crypto";
import { events } from "../src/db";
import { Store } from "../src/store";
import { testDatabase } from "./database";

const origin = "https://trybox.test";
const invite = randomUUID();
let database: Awaited<ReturnType<typeof testDatabase>>;
let store: Store;
let app: ReturnType<typeof api>;
let owner: string;
let cookie: string;

beforeAll(async () => {
  database = await testDatabase();
  store = new Store(database.db, vault(randomBytes(32)));
  owner = store.vault.sign("invite:" + invite);
  app = api(store, { origin, invites: [invite] }, database.notifications);
  const response = await app.request("/api/login", {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({ inviteCode: invite }),
  });
  cookie = response.headers.get("set-cookie")!.split(";")[0];
});

beforeEach(async () => {
  await database.db.execute(sql`truncate sessions cascade`);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});
afterAll(() => database.close());

async function open(id: string, lastId?: number, after = 0) {
  const headers = new Headers({ cookie });
  if (lastId !== undefined) headers.set("last-event-id", String(lastId));
  const response = await app.request(
    `/api/sessions/${id}/events?after=${after}`,
    {
      headers,
    },
  );
  expect(response.status).toBe(200);
  const reader = response
    .body!.pipeThrough(new TextDecoderStream())
    .getReader();
  const read = async () => (await reader.read()).value;
  expect(await read()).toBe(": connected\n\n");
  return { read, close: () => reader.cancel() };
}

it("keeps idle streams alive without history reads and wakes only the committed session", async () => {
  const { id } = await store.launch(owner, "flatnotes", randomUUID());
  const history = vi.spyOn(store, "history");
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  const stream = await open(id);
  try {
    expect(await stream.read()).toContain('"phase":"queued"');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await stream.read()).toBe(": keepalive\n\n");
    await store.launch("another", "flatnotes", randomUUID());
    await expect(
      database.db.transaction(async (tx) => {
        await tx.insert(events).values({
          session: id,
          phase: "ready",
          message: "rollback",
          time: Date.now(),
        });
        throw new Error("rollback");
      }),
    ).rejects.toThrow("rollback");
    expect(history).toHaveBeenCalledTimes(1);
    await store.destroy(owner, id);
    expect(await stream.read()).toContain('"phase":"destroying"');
    expect(history).toHaveBeenCalledTimes(2);
  } finally {
    await stream.close();
  }
  await vi.advanceTimersByTimeAsync(0);
  database.notifications.catchUp();
  expect(history).toHaveBeenCalledTimes(2);
  expect(vi.getTimerCount()).toBe(0);
});

it("starts after the last event in the authenticated detail snapshot", async () => {
  const { id } = await store.launch(owner, "flatnotes", randomUUID());
  const response = await app.request(`/api/sessions/${id}`, {
    headers: { cookie },
  });
  expect(response.status).toBe(200);
  const detail = await response.json();
  expect(detail.phase).toBe("queued");
  await store.destroy(owner, id);
  const stream = await open(id, undefined, detail.events.at(-1).id);
  try {
    expect(await stream.read()).toContain('"phase":"destroying"');
  } finally {
    await stream.close();
  }
});

it("prefers Last-Event-ID over the initial cursor and catches commits during replay", async () => {
  const { id } = await store.launch(owner, "flatnotes", randomUUID());
  const [queued] = await store.history(id);
  const history = store.history.bind(store);
  const spy = vi
    .spyOn(store, "history")
    .mockImplementationOnce(async (session, after) => {
      const snapshot = await history(session, after);
      await store.destroy(owner, id);
      return snapshot;
    });
  const stream = await open(id, queued.id);
  try {
    const event = await stream.read();
    expect(event).toContain('"phase":"destroying"');
    const last = (await history(id)).at(-1)!;
    expect(event).toContain("id: " + last.id);
    expect(spy.mock.calls).toEqual([
      [id, queued.id],
      [id, queued.id],
    ]);
  } finally {
    await stream.close();
  }
});

it("keeps independent cursors for two tabs and drops the closed subscriber", async () => {
  const { id } = await store.launch(owner, "flatnotes", randomUUID());
  const [queued] = await store.history(id);
  const first = await open(id);
  const second = await open(id, queued.id);
  try {
    expect(await first.read()).toContain('"phase":"queued"');
    await store.destroy(owner, id);
    const change = await first.read();
    expect(change).toContain('"phase":"destroying"');
    expect(await second.read()).toBe(change);
    await first.close();
    const history = vi.spyOn(store, "history");
    await database.db.insert(events).values({
      session: id,
      phase: "destroyed",
      message: "Removed.",
      time: Date.now(),
    });
    expect(await second.read()).toContain('"phase":"destroyed"');
    expect(history).toHaveBeenCalledTimes(1);
  } finally {
    await first.close();
    await second.close();
  }
});
