/**
 * @nivasgo/api-client: everything under ./gen is GENERATED from apps/api/openapi.json by
 * `pnpm gen:api`. Do not edit it and never hand-write API request/response types; change the
 * API, then regenerate. This file only adds small helpers on top of the generated SDK.
 */
import { createClient, createConfig, type Client } from "./gen/client";
import { health } from "./gen/sdk.gen";

export * from "./gen";
export { client as defaultClient } from "./gen/client.gen";
export type { Client } from "./gen/client";

/**
 * Sends the generated client's Request as URL + init with a plain-text body. A Request whose body has
 * become a stream (as Next's server fetch makes it) turns every 401 answer into a network error ("fetch
 * failed", per the fetch standard), so "wrong code" or "Email or password is incorrect" would show as
 * "Something went wrong". Our API bodies are JSON text, so reading them first is safe. It also works for React
 * Native, whose Request keeps the body without exposing `body` (see the test).
 */
export function textBodyFetch(fetchImpl: typeof fetch = fetch): typeof fetch {
  return async (input, init) => {
    if (!(input instanceof Request)) return fetchImpl(input, init);
    // Read the text for every method that can carry a body. React Native's Request has no `body` property
    // (no streams there), so checking `input.body` first sent every POST from the app with an empty body.
    const text = input.method === "GET" || input.method === "HEAD" ? "" : await input.text();
    const body = text === "" ? undefined : text;
    return fetchImpl(input.url, {
      method: input.method,
      headers: input.headers,
      body,
      redirect: input.redirect,
      signal: input.signal,
      ...init,
    });
  };
}

/**
 * A client bound to one API base URL (e.g. http://localhost:8000), optionally authenticated. `headers` are
 * sent with every call (the web servers add X-Forwarded-For with the visitor's IP).
 */
export function createApiClient(
  baseUrl: string,
  fetchImpl?: typeof fetch,
  accessToken?: string,
  headers: Record<string, string> = {},
): Client {
  const all = { ...headers, ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}) };
  return createClient(
    createConfig({
      baseUrl,
      fetch: textBodyFetch(fetchImpl ?? ((input, init) => fetch(input, init))),
      ...(Object.keys(all).length ? { headers: all } : {}),
    }),
  );
}

/** The stable error `code` of a failed call (RFC 9457 problem), or "network_error". */
export function problemCode(error: unknown): string {
  if (error && typeof error === "object" && "code" in error && typeof error.code === "string") {
    return error.code;
  }
  return "network_error";
}

/**
 * The numbers a problem carries (`counts`), e.g. `{ limit, current }` of a `plan_limit_*` refusal. Numbers only,
 * never personal data; undefined when there are none.
 */
export function problemCounts(error: unknown): Record<string, number> | undefined {
  if (error && typeof error === "object" && "counts" in error) {
    const value = (error as { counts?: unknown }).counts;
    if (value && typeof value === "object") {
      const out: Record<string, number> = {};
      for (const [k, v] of Object.entries(value)) if (typeof v === "number") out[k] = v;
      return out;
    }
  }
  return undefined;
}

/** Seconds to wait after a 429 (`retry_after` of the problem), if any. */
export function retryAfter(error: unknown): number | undefined {
  if (error && typeof error === "object" && "retry_after" in error) {
    const value = (error as { retry_after?: unknown }).retry_after;
    return typeof value === "number" ? value : undefined;
  }
  return undefined;
}

export type ApiStatus =
  { state: "connected"; version: string } | { state: "unreachable"; reason: string };

/**
 * Calls GET /v1/health. "connected" means the API answered AND its database is reachable.
 * Never throws; the reason is safe to show (contains no data).
 */
export async function checkApi(
  baseUrl: string,
  options: { timeoutMs?: number; fetch?: typeof fetch } = {},
): Promise<ApiStatus> {
  // AbortController + timer rather than AbortSignal.timeout(): works on Node, browsers and Hermes.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 3000);
  try {
    const { data, error, response } = await health({
      client: createApiClient(baseUrl, options.fetch),
      signal: controller.signal,
    });
    // The generated client reports network failures as `error` with no response, not a throw.
    if (!response) {
      return {
        state: "unreachable",
        reason: error instanceof Error ? error.name : "network error",
      };
    }
    if (data?.status === "ok" && data.database === "ok") {
      return { state: "connected", version: data.version };
    }
    if (data?.database === "unavailable")
      return { state: "unreachable", reason: "database unavailable" };
    return { state: "unreachable", reason: `HTTP ${response.status}` };
  } catch (e) {
    return { state: "unreachable", reason: e instanceof Error ? e.name : "network error" };
  } finally {
    clearTimeout(timer);
  }
}
