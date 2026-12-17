import { hc } from "hono/client";
import type { AppType } from "../../src/api";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const request: typeof fetch = async (url, init) => {
  const response = await fetch(url, { ...init, cache: "no-store" }).catch(
    (error) => {
      if (init?.signal?.aborted) throw error;
      throw new ApiError(
        0,
        "Couldn’t reach Trybox. Check your connection and try again.",
      );
    },
  );
  if (!response.ok) {
    const problem = await response.json().catch(() => null);
    throw new ApiError(
      response.status,
      typeof problem?.error === "string"
        ? problem.error
        : "Something went wrong. Please try again.",
    );
  }
  return response;
};

export const client = hc<AppType>("/", { fetch: request }).api;
