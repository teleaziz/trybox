import { queryOptions } from "@tanstack/react-query";
import type { InferResponseType } from "hono/client";
import { client } from "../../lib/client";

export type Template = InferResponseType<typeof client.templates.$get>[number];
export type AppInfo = Pick<Template, "name" | "login" | "icon" | "theme">;

export const templatesQuery = queryOptions({
  queryKey: ["templates"],
  queryFn: async ({ signal }) =>
    (await client.templates.$get({}, { init: { signal } })).json(),
  staleTime: 300_000,
});

// Session history can outlive a catalog entry.
export function appInfo(
  templates: Template[] | undefined,
  id: string,
): AppInfo {
  return (
    templates?.find((app) => app.id === id) ?? {
      name: id,
      login: "username",
      icon: "box",
      theme: "blue",
    }
  );
}
