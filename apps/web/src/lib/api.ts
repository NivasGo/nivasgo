import "server-only";
import { createApiClient, type Client } from "@nivasgo/api-client";
import { apiHeaders, apiUrl, visitorHeaders } from "@nivasgo/web-session";

/**
 * Client for public (unauthenticated) API data. Responses are cached by Next for `revalidate`
 * seconds: availability is confirmed at most daily, so a minute of staleness is fine and keeps
 * SEO pages fast. Personal data never goes through this client.
 */
export function publicClient(revalidate = 60): Client {
  const cachedFetch: typeof fetch = (input, init) =>
    fetch(input, { ...init, next: { revalidate } } as RequestInit);
  return createApiClient(apiUrl(), cachedFetch, undefined, apiHeaders());
}

/**
 * Client for public data that must never be cached (payment status, pay links, help feedback). Never cached,
 * so it can carry the visitor's IP for the API's per-IP limits.
 */
export async function liveClient(): Promise<Client> {
  const noStore: typeof fetch = (input, init) => fetch(input, { ...init, cache: "no-store" });
  return createApiClient(apiUrl(), noStore, undefined, apiHeaders(await visitorHeaders()));
}
