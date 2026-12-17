import {
  occupiesSlot,
  type Phase,
  type Session,
  type SessionEvent,
} from "../../../src/contracts";
import type { SessionDetail } from "./queries";

export const labels = {
  queued: "Queued",
  creating: "Creating",
  configuring: "Configuring",
  deploying: "Deploying",
  checking: "Checking",
  ready: "Ready",
  unavailable: "Unavailable",
  destroying: "Destroying",
  destroyed: "Destroyed",
  expired: "Expired",
  failed: "Failed",
  cleanup_failed: "Cleanup failed",
} satisfies Record<Phase, string>;

export function shouldStream(session: Pick<Session, "phase">) {
  return occupiesSlot(session) && session.phase !== "cleanup_failed";
}

export function sessionView(session: Session, now: number) {
  const { phase, credentials, url, expiresAt } = session;
  const expires = expiresAt ? Date.parse(expiresAt) : null;
  switch (phase) {
    case "ready":
      if (expires !== null && expires <= now)
        return { kind: "expiring" } as const;
      if (!credentials || !url) return { kind: "refreshing" } as const;
      return { kind: "ready", credentials, url, expires } as const;
    case "unavailable":
      return { kind: "unavailable", expires } as const;
    case "destroying":
      return { kind: "destroying" } as const;
    case "destroyed":
    case "expired":
    case "failed":
    case "cleanup_failed":
      return { kind: "finished", phase } as const;
    case "queued":
    case "creating":
    case "configuring":
    case "deploying":
    case "checking":
      return {
        kind: "launching",
        elapsed: now - Date.parse(session.createdAt),
      } as const;
  }
}

export function parseEvent(data: string): SessionEvent | null {
  try {
    const event = JSON.parse(data);
    if (
      Number.isSafeInteger(event?.id) &&
      event.id > 0 &&
      typeof event.phase === "string" &&
      Object.hasOwn(labels, event.phase) &&
      typeof event.message === "string" &&
      typeof event.at === "string"
    )
      return {
        id: event.id,
        phase: event.phase,
        message: event.message,
        at: event.at,
      };
  } catch {
    // An unreadable event requires a new snapshot.
  }
  return null;
}

export function lastEventId(session?: SessionDetail) {
  return session?.events.at(-1)?.id ?? 0;
}

export function applyEvent(
  session: SessionDetail,
  event: SessionEvent,
): SessionDetail {
  if (event.id <= lastEventId(session)) return session;
  // A DELETE receipt can arrive before the stream delivers older launch events.
  const stopping = session.phase === "destroying" && shouldStream(event);
  return {
    ...session,
    phase: stopping ? "destroying" : event.phase,
    credentials: null,
    url: null,
    events: [...session.events, event],
  };
}
