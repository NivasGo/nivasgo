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

/** A client bound to one API base URL (e.g. http://localhost:8000), optionally authenticated. */
export function createApiClient(
  baseUrl: string,
  fetchImpl?: typeof fetch,
  accessToken?: string,
): Client {
  return createClient(
    createConfig({
      baseUrl,
      ...(fetchImpl ? { fetch: fetchImpl } : {}),
      ...(accessToken ? { headers: { Authorization: `Bearer ${accessToken}` } } : {}),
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
