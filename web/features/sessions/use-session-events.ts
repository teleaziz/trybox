import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { occupiesSlot } from "../../../src/contracts";
import { sessionParam, sessionQueries, sessionRoute } from "./queries";
import {
  applyEvent,
  lastEventId,
  parseEvent,
  shouldStream,
} from "./session-state";

export function useSession(id: string) {
  const cache = useQueryClient();
  const [connected, setConnected] = useState(false);
  const query = useQuery({
    ...sessionQueries.detail(id),
    refetchInterval: ({ state: { data, status } }) => {
      if (data && !occupiesSlot(data)) return false;
      // Operator retries can change cleanup_failed after its stream closes.
      return connected && status === "success" && data && shouldStream(data)
        ? false
        : 15_000;
    },
  });
  const enabled = !!query.data && shouldStream(query.data);

  useEffect(() => {
    if (!enabled || typeof EventSource === "undefined") return;
    const { queryKey } = sessionQueries.detail(id);
    const url = sessionRoute.events.$path(sessionParam(id));
    const after = lastEventId(cache.getQueryData(queryKey));
    const source = new EventSource(url + "?after=" + after);
    const refresh = () => void cache.invalidateQueries({ queryKey });
    source.onopen = () => setConnected(true);
    source.onerror = () => setConnected(false);
    source.onmessage = ({ data }) => {
      const event = parseEvent(data);
      if (!event) return refresh();
      const current = cache.getQueryData(queryKey);
      if (!current) return;
      const next = applyEvent(current, event);
      if (next === current) return;

      // Never let an older in-flight snapshot overwrite a committed event.
      void cache.cancelQueries({ queryKey });
      cache.setQueryData(queryKey, next);
      if (current.phase !== next.phase)
        void cache.invalidateQueries({
          queryKey: sessionQueries.list.queryKey,
        });
      // Only the authenticated snapshot carries the login and failure details.
      if (
        next.phase === "ready" ||
        next.phase === "failed" ||
        next.phase === "cleanup_failed"
      )
        refresh();
    };
    return () => {
      source.close();
      setConnected(false);
    };
  }, [cache, id, enabled]);

  return query;
}
