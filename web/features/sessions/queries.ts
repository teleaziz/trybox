import { queryOptions } from "@tanstack/react-query";
import type { InferResponseType } from "hono/client";
import { client } from "../../lib/client";

export const sessionRoute = client.sessions[":id"];
export type SessionDetail = InferResponseType<typeof sessionRoute.$get>;
export const sessionParam = (id: string) => ({
  param: { id: encodeURIComponent(id) },
});

export const sessionQueries = {
  list: queryOptions({
    queryKey: ["sessions", "list"],
    queryFn: async ({ signal }) =>
      (await client.sessions.$get({}, { init: { signal } })).json(),
    refetchInterval: 20_000,
    staleTime: 2_000,
  }),
  detail: (id: string) =>
    queryOptions({
      queryKey: ["sessions", "detail", id],
      queryFn: async ({ signal }) =>
        (
          await sessionRoute.$get(sessionParam(id), { init: { signal } })
        ).json(),
      gcTime: 0,
    }),
};
