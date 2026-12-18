import type { TypedDocumentNode } from "@graphql-typed-document-node/core";
import { getOperationAST, print } from "graphql";
import { ProviderError, RequestNotSent } from "../provider";

export interface RailwayOptions {
  projectId: string;
  environmentId: string;
  token: string;
  tokenType: "project" | "workspace";
}

// Never propagate a provider response or request object into a log or session event.
// Both can include variable values, and partial GraphQL results can mask auth errors.
function classify(status: number, errors?: unknown): ProviderError["kind"] {
  const message = JSON.stringify(errors);
  if (
    status === 401 ||
    status === 403 ||
    /unauth|forbidden|permission|access.denied|not.authori/i.test(message)
  )
    return "denied";
  if (
    status === 429 ||
    status === 408 ||
    status >= 500 ||
    /rate.limit|timeout|internal.server|temporar/i.test(message)
  )
    return "retry";
  return "invalid";
}

// Extension values can contain arbitrary text. Only report recognized codes.
const knownCodes = [
  "BAD_USER_INPUT",
  "FORBIDDEN",
  "GRAPHQL_VALIDATION_FAILED",
  "INTERNAL_SERVER_ERROR",
  "NOT_FOUND",
  "RATE_LIMITED",
  "UNAUTHENTICATED",
] as const;

export function client({ token, tokenType }: RailwayOptions) {
  // Reject invalid header bytes before constructing Headers, whose native
  // exception can include the unredacted value.
  if (!/^[\x21-\x7e]+$/.test(token)) throw new ProviderError("denied");
  const headers = new Headers({ "content-type": "application/json" });
  if (tokenType === "project") headers.set("project-access-token", token);
  else if (tokenType === "workspace")
    headers.set("authorization", "Bearer " + token);
  else throw new ProviderError("invalid");

  // Share the cooldown with inventory checks. The worker schedules retries.
  let resumeAt = 0;

  return async function request<T, V>(
    document: TypedDocumentNode<T, V>,
    variables: NoInfer<V>,
  ): Promise<T> {
    const operation = getOperationAST(document)?.name?.value ?? "unknown";
    if (Date.now() < resumeAt)
      throw new RequestNotSent({ operation, errorSource: "cooldown" });
    let httpStatus: number | undefined;
    try {
      const response = await fetch("https://backboard.railway.com/graphql/v2", {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(8_000),
        headers,
        body: JSON.stringify({ query: print(document), variables }),
      });
      httpStatus = response.status;
      if (response.status === 429 || response.status === 503) {
        const value = response.headers.get("Retry-After")?.trim() ?? "";
        const until = /^\d+$/.test(value)
          ? Date.now() + Number(value) * 1000
          : Date.parse(value);
        if (Number.isFinite(until)) resumeAt = Math.max(resumeAt, until);
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        throw new ProviderError(classify(httpStatus), {
          operation,
          httpStatus,
          errorSource: "http",
        });
      }
      const body = (await response.json()) as {
        data?: T;
        errors?: { extensions?: { code?: unknown } }[];
      };
      if (body.errors?.length || !body.data) {
        const code = body.errors?.[0]?.extensions?.code;
        throw new ProviderError(classify(httpStatus, body.errors), {
          operation,
          httpStatus,
          errorSource: body.errors?.length ? "graphql" : "missing_data",
          graphqlCode: knownCodes.find((known) => known === code),
        });
      }
      return body.data;
    } catch (error) {
      if (error instanceof ProviderError) throw error;
      throw new ProviderError("retry", {
        operation,
        httpStatus,
        errorSource:
          error instanceof DOMException && error.name === "TimeoutError"
            ? "timeout"
            : error instanceof SyntaxError
              ? "invalid_json"
              : "transport",
      });
    }
  };
}
