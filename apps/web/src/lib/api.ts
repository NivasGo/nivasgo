import "server-only";
import { createApiClient, type Client } from "@nivasgo/api-client";
import { apiUrl } from "@nivasgo/web-session";

/**
 * Client for public (unauthenticated) API data. Responses are cached by Next for `revalidate`
 * seconds: availability is confirmed at most daily, so a minute of staleness is fine and keeps
 * SEO pages fast. Personal data never goes through this client.
 */
export function publicClient(revalidate = 60): Client {
  const cachedFetch: typeof fetch = (input, init) =>
    fetch(input, { ...init, next: { revalidate } } as RequestInit);
  return createApiClient(apiUrl(), cachedFetch);
}

/** Client for public data that must never be cached (payment status, pay links). */
export function liveClient(): Client {
  const noStore: typeof fetch = (input, init) => fetch(input, { ...init, cache: "no-store" });
  return createApiClient(apiUrl(), noStore);
}
