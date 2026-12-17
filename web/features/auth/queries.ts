import { useEffect } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { client } from "../../lib/client";
import { identityKey } from "../../lib/query-client";

// The cookie is shared by tabs. Never let a different invite inherit cached
// session data, and never send credentials over this channel.
const auth =
  typeof BroadcastChannel !== "undefined"
    ? new BroadcastChannel("trybox-auth")
    : null;

export function useMe() {
  useEffect(() => {
    const reset = () => location.reload();
    auth?.addEventListener("message", reset);
    return () => auth?.removeEventListener("message", reset);
  }, []);
  return useQuery({
    queryKey: identityKey,
    queryFn: async ({ signal }) =>
      (await client.me.$get({}, { init: { signal } })).json(),
    staleTime: 5_000,
  });
}

export function useLogin() {
  const cache = useQueryClient();
  return useMutation({
    mutationFn: async (inviteCode: string) =>
      (await client.login.$post({ json: { inviteCode } })).json(),
    onSuccess: async (me) => {
      await cache.cancelQueries();
      cache.removeQueries({
        predicate: (query) => query.queryKey[0] !== identityKey[0],
      });
      cache.setQueryData(identityKey, me);
      auth?.postMessage("changed");
    },
    gcTime: 0,
  });
}

export function useLogout() {
  const cache = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      await client.logout.$post(
        {},
        { headers: { "Content-Type": "application/json" } },
      );
    },
    onSuccess: () => {
      auth?.postMessage("changed");
      cache.clear();
      location.replace("/");
    },
  });
}
