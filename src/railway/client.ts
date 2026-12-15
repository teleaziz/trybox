import type { TypedDocumentNode } from "@graphql-typed-document-node/core";
import { print } from "graphql";
import { ProviderError, RequestNotSent } from "../provider";

export interface RailwayOptions {
  projectId: string;
  environmentId: string;
  token: string;
  tokenType: "project" | "workspace";
}

// Never propagate a provider response or request object into a log or session event.
// Both can include variable values, and partial GraphQL results can mask auth errors.
function classify(status: number, errors: unknown): ProviderError {
  const message = JSON.stringify(errors);
  if (
    status === 401 ||
    status === 403 ||
    /unauth|forbidden|permission|access.denied|not.authori/i.test(message)
  )
    return new ProviderError("denied");
  if (
    status === 429 ||
    status === 408 ||
    status >= 500 ||
    /rate.limit|timeout|internal.server|temporar/i.test(message)
  )
    return new ProviderError("retry");
  return new ProviderError("invalid");
}

export function client({ token, tokenType }: RailwayOptions) {
  // Reject invalid header bytes before constructing Headers, whose native
  // exception can include the unredacted value.
  if (!/^[\x21-\x7e]+$/.test(token)) throw new ProviderError("denied");
  const headers = new Headers({ "content-type": "application/json" });
  if (tokenType === "project") headers.set("project-access-token", token);
  else if (tokenType === "workspace")
    headers.set("authorization", "Bearer " + token);
  else throw new ProviderError("invalid");

  // Share the provider's cooldown across both worker loops. The durable job
  // runner owns retries and deadlines, so never sleep while holding a lease.
  let resumeAt = 0;

  return async function request<T, V>(
    document: TypedDocumentNode<T, V>,
    variables: NoInfer<V>,
  ): Promise<T> {
    if (Date.now() < resumeAt) throw new RequestNotSent();
    try {
      const response = await fetch("https://backboard.railway.com/graphql/v2", {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(8_000),
        headers,
        body: JSON.stringify({ query: print(document), variables }),
      });
      if (response.status === 429 || response.status === 503) {
        const value = response.headers.get("Retry-After")?.trim() ?? "";
        const until = /^\d+$/.test(value)
          ? Date.now() + Number(value) * 1000
          : Date.parse(value);
        if (Number.isFinite(until)) resumeAt = Math.max(resumeAt, until);
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        throw classify(response.status, []);
      }
      const body = (await response.json()) as { data?: T; errors?: unknown[] };
      if (body.errors?.length || !body.data)
        throw classify(response.status, body.errors);
      return body.data;
    } catch (error) {
      if (error instanceof ProviderError) throw error;
      throw new ProviderError("retry");
    }
  };
}
