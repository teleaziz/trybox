import { useEffect, useState } from "react";
import { QueryClient, useQuery } from "@tanstack/react-query";
import type { Me, Session, SessionEvent } from "../src/contracts";
import { occupiesSlot } from "../src/contracts";

export const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false } },
});

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function api<T>(
  path: string,
  method = "GET",
  body?: unknown,
): Promise<T> {
  const response = await fetch(`/api/${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
  }).catch(() => {
    throw new ApiError(
      0,
      "Couldn’t reach Trybox. Check your connection and try again.",
    );
  });
  if (response.status === 401 && !["login", "me"].includes(path)) {
    void queryClient.invalidateQueries({ queryKey: ["me"] });
  }
  if (!response.ok) {
    const problem = await response.json().catch(() => null);
    throw new ApiError(
      response.status,
      problem?.error || "Something went wrong. Please try again.",
    );
  }
  return (response.status === 204 ? undefined : await response.json()) as T;
}

export function useMe() {
  return useQuery({
    queryKey: ["me"],
    queryFn: () => api<Me>("me"),
    staleTime: 5_000,
  });
}

export function isFinished(session: Session) {
  return !occupiesSlot(session) || session.phase === "cleanup_failed";
}

export function useSessions() {
  return useQuery({
    queryKey: ["sessions"],
    queryFn: () => api<Session[]>("sessions"),
    refetchInterval: 20_000,
    staleTime: 2_000,
  });
}

export function useSession(id: string) {
  const path = `sessions/${encodeURIComponent(id)}`;
  const query = useQuery({
    queryKey: ["session", id],
    queryFn: () => api<Session & { events: SessionEvent[] }>(path),
    gcTime: 0,
    refetchInterval: ({ state: { data } }) => {
      // An operator can retry failed cleanup after the event stream closes.
      if (data && !occupiesSlot(data)) return false;
      return 15_000;
    },
  });

  const streaming = !!query.data && !isFinished(query.data);
  useEffect(() => {
    if (!streaming) return;
    const source = new EventSource(`/api/${path}/events`);
    // One refetch handles a burst of persisted events replayed on reconnect.
    let timer: number | undefined;
    const refresh = () => {
      timer = undefined;
      void queryClient.invalidateQueries({ queryKey: ["session", id] });
      void queryClient.invalidateQueries({ queryKey: ["sessions"] });
    };
    const schedule = () => {
      timer ??= window.setTimeout(refresh, 60);
    };
    source.onopen = schedule;
    source.onmessage = schedule;
    return () => {
      window.clearTimeout(timer);
      source.close();
    };
  }, [id, path, streaming]);
  return query;
}

export function useNow() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

export function duration(ms: number) {
  const seconds = Math.max(Math.ceil(ms / 1000), 0);
  return [Math.floor(seconds / 60), seconds % 60]
    .map((n) => String(n).padStart(2, "0"))
    .join(":");
}

export function time(iso: string) {
  return new Date(iso).toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
}
