import { useRef } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import type { TemplateId } from "../../../src/contracts";
import { ApiError, client } from "../../lib/client";
import { sessionParam, sessionQueries, sessionRoute } from "./queries";
import { shouldStream } from "./session-state";

export function useLaunch(templateId: TemplateId) {
  const navigate = useNavigate();
  const cache = useQueryClient();
  const storageKey = "trybox:launch:" + templateId;
  const pending = useRef<string | null>(null);

  function remember(key: string | null) {
    pending.current = key;
    try {
      if (key) sessionStorage.setItem(storageKey, key);
      else sessionStorage.removeItem(storageKey);
    } catch {
      // Storage can be disabled. Keep retries idempotent within this page.
    }
  }

  function launchKey() {
    if (pending.current) return pending.current;
    let stored: string | null = null;
    try {
      stored = sessionStorage.getItem(storageKey);
    } catch {
      // The in-memory key still covers retries on this page.
    }
    const key = stored ?? crypto.randomUUID();
    remember(key);
    return key;
  }

  return useMutation({
    mutationFn: async () => {
      const response = await client.sessions.$post({
        json: { templateId, idempotencyKey: launchKey() },
      });
      return response.json();
    },
    onSuccess: async (session) => {
      remember(null);
      void cache.invalidateQueries({ queryKey: sessionQueries.list.queryKey });
      await navigate({ to: "/sessions/$id", params: { id: session.id } });
    },
    onError: (error) => {
      if (
        error instanceof ApiError &&
        [400, 403, 409, 429].includes(error.status)
      )
        remember(null);
    },
  });
}

export function useDestroy(id: string) {
  const cache = useQueryClient();
  const { queryKey } = sessionQueries.detail(id);
  return useMutation({
    mutationFn: async () =>
      (await sessionRoute.$delete(sessionParam(id))).json(),
    onSuccess: (session) => {
      const current = cache.getQueryData(queryKey);
      if (current && shouldStream(current)) {
        void cache.cancelQueries({ queryKey });
        cache.setQueryData(queryKey, { ...session, events: current.events });
      }
      void cache.invalidateQueries({ queryKey: sessionQueries.list.queryKey });
    },
    onError: () => cache.invalidateQueries({ queryKey }),
  });
}
