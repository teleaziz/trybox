import { randomUUID } from "node:crypto";
import { expect, expectTypeOf, it } from "vitest";
import type { InferRequestType, InferResponseType } from "hono/client";
import type { Session, SessionEvent, TemplateId } from "../src/contracts";
import type { client } from "../web/lib/client";
import type { SessionDetail } from "../web/features/sessions/queries";
import {
  applyEvent,
  lastEventId,
  parseEvent,
  sessionView,
  shouldStream,
} from "../web/features/sessions/session-state";

it("infers the launch body and response shapes directly from the Hono routes", () => {
  type Launch = typeof client.sessions.$post;
  expectTypeOf<InferRequestType<Launch>["json"]>().toEqualTypeOf<{
    templateId: TemplateId;
    idempotencyKey: string;
  }>();
  expectTypeOf<InferResponseType<Launch>>().toEqualTypeOf<Session>();
  expectTypeOf<Omit<SessionDetail, "events">>().toEqualTypeOf<Session>();
  expectTypeOf<SessionDetail["events"]>().toEqualTypeOf<SessionEvent[]>();
});

const now = Date.now();
const at = new Date(now).toISOString();
const initial: SessionDetail = {
  id: randomUUID(),
  templateId: "flatnotes",
  phase: "queued",
  createdAt: at,
  readyAt: null,
  expiresAt: null,
  url: null,
  credentials: null,
  error: null,
  cleanupError: null,
  events: [{ id: 5, phase: "queued", at, message: "Launch queued." }],
};

it("applies incremental events once, allowing gaps from other sessions", () => {
  const update = {
    id: 12,
    phase: "deploying",
    at,
    message: "Deployment started.",
  } as const;
  const next = applyEvent(initial, update);
  expect(lastEventId(next)).toBe(12);
  expect(next.events).toEqual([...initial.events, update]);
  expect(next.phase).toBe("deploying");
  expect(applyEvent(next, update)).toBe(next);
  expect(applyEvent(next, initial.events[0])).toBe(next);
});

it("never takes credentials from an event and hides access at expiry or removal", () => {
  const credentials = { username: randomUUID(), password: randomUUID() };
  const url = "https://example.invalid";
  const event = parseEvent(
    JSON.stringify({
      id: 6,
      phase: "ready",
      message: "Ready",
      at,
      credentials,
      url,
    }),
  );
  expect(event).toEqual({ id: 6, phase: "ready", message: "Ready", at });
  const pending = applyEvent(initial, event!);
  expect(sessionView(pending, now).kind).toBe("refreshing");
  const ready = {
    ...pending,
    readyAt: at,
    credentials,
    url,
    expiresAt: new Date(now + 5000).toISOString(),
  };
  expect(sessionView(ready, now).kind).toBe("ready");
  expect(sessionView(ready, now + 5000).kind).toBe("expiring");
  const stopped = applyEvent(ready, {
    id: 7,
    phase: "destroying",
    at,
    message: "Removal requested.",
  });
  expect(stopped).toMatchObject({ credentials: null, url: null });
  expect(sessionView(stopped, now).kind).toBe("destroying");
});

it("keeps a DELETE receipt ahead of queued stream messages", () => {
  const updated = applyEvent(
    { ...initial, phase: "destroying" },
    { id: 6, phase: "ready", at, message: "Ready" },
  );
  expect(updated.phase).toBe("destroying");
  expect(shouldStream(updated)).toBe(true);
  const failed = applyEvent(updated, {
    id: 7,
    phase: "cleanup_failed",
    at,
    message: "Review needed.",
  });
  expect(shouldStream(failed)).toBe(false);
  expect(sessionView(failed, now)).toEqual({
    kind: "finished",
    phase: "cleanup_failed",
  });
});

it("rejects malformed or unknown event payloads", () => {
  for (const data of [
    "",
    "null",
    "[]",
    JSON.stringify({ ...initial.events[0], phase: "other" }),
    JSON.stringify({ ...initial.events[0], id: -1 }),
  ])
    expect(parseEvent(data)).toBeNull();
});
