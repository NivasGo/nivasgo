/**
 * Server-side session helpers for Server Components and Server Actions (BFF, docs/adr/0013).
 * Tokens are stored only in httpOnly cookies and used only on the server; browser JavaScript
 * never sees them. Cookies can be written only from Server Actions, Route Handlers and the proxy.
 */
import { cookies, headers } from "next/headers";
import {
  createApiClient,
  logout,
  logoutWithRefreshToken,
  me,
  type AuthResult,
  type Client,
  type Me,
} from "@nivasgo/api-client";
import { apiHeaders, apiUrl, cookieOptions, type SessionConfig } from "./config";
import { forwardFor, visitorIpFrom } from "./visitor-ip";

export { ADMIN_SESSION, WEB_SESSION, apiHeaders, apiUrl, type SessionConfig } from "./config";
export { forwardFor, originAuthorized, originConfigProblems, visitorIpFrom } from "./visitor-ip";

/** X-Forwarded-For for the current visitor (Server Components, Server Actions, Route Handlers). */
export async function visitorHeaders(): Promise<Record<string, string>> {
  try {
    return forwardFor(visitorIpFrom(await headers()));
  } catch {
    return {}; // outside a request (build time): nothing to forward
  }
}

/**
 * An API client for calls made on behalf of this visitor: their IP goes along so per-IP limits apply to
 * them alone. Not for cached public reads (the header would split Next's fetch cache per visitor).
 */
export async function apiClient(accessToken?: string): Promise<Client> {
  return createApiClient(apiUrl(), undefined, accessToken, apiHeaders(await visitorHeaders()));
}

/** Server Actions only: store the tokens returned by verifyOtp / refresh. */
export async function storeSession(config: SessionConfig, result: AuthResult): Promise<void> {
  const jar = await cookies();
  jar.set(
    config.accessCookie,
    result.access_token,
    cookieOptions(config, result.access_token_expires_at),
  );
  jar.set(
    config.refreshCookie,
    result.refresh_token,
    cookieOptions(config, result.refresh_token_expires_at),
  );
}

/** About 400 days: the longest lifetime browsers accept for a cookie. */
const DEVICE_COOKIE_DAYS = 400;

/**
 * Server Actions only: this browser's device id, created on first use. A random value in an httpOnly
 * cookie (never readable by page scripts), sent to the API as X-Device-Id when logging in so owners and
 * wardens are told about logins from new devices. The API stores only a keyed hash of it.
 */
export async function deviceId(config: SessionConfig): Promise<string> {
  const jar = await cookies();
  const existing = jar.get(config.deviceCookie)?.value;
  if (existing && /^[A-Za-z0-9_-]{16,64}$/.test(existing)) return existing;
  const id = crypto.randomUUID();
  jar.set(
    config.deviceCookie,
    id,
    cookieOptions(config, new Date(Date.now() + DEVICE_COOKIE_DAYS * 86_400_000)),
  );
  return id;
}

/**
 * Server Actions only: the headers for a login call. X-Device-Id (above) and the browser's User-Agent as
 * X-Client-User-Agent, so a "new login" email can say "Chrome on Windows" (the API sees only this server's own
 * User-Agent otherwise). The API reads just the browser and system names from it and never stores it.
 */
export async function loginHeaders(config: SessionConfig): Promise<Record<string, string>> {
  const id = await deviceId(config);
  let agent = "";
  try {
    agent = ((await headers()).get("user-agent") ?? "").slice(0, 400);
  } catch {
    // outside a request: no browser to describe
  }
  return agent ? { "x-device-id": id, "x-client-user-agent": agent } : { "x-device-id": id };
}

/**
 * Server Actions only: revoke the session at the API and drop the cookies. The access token lasts 15 minutes, so
 * the refresh token ends the session when it has expired; logging out must work even if the API call fails.
 */
export async function endSession(config: SessionConfig): Promise<void> {
  const jar = await cookies();
  const token = jar.get(config.accessCookie)?.value;
  const refresh = jar.get(config.refreshCookie)?.value;
  const client = await apiClient();
  await Promise.all([
    token ? logout({ client: await apiClient(token) }).catch(() => undefined) : undefined,
    refresh
      ? logoutWithRefreshToken({ client, body: { refresh_token: refresh } }).catch(() => undefined)
      : undefined,
  ]);
  jar.delete(config.accessCookie);
  jar.delete(config.refreshCookie);
}

/** An API client authenticated as the current visitor (or anonymous). */
export async function sessionClient(config: SessionConfig): Promise<Client> {
  const token = (await cookies()).get(config.accessCookie)?.value;
  return apiClient(token);
}

/** The logged-in user, or null. The proxy refreshes tokens before pages render. */
export async function currentUser(config: SessionConfig): Promise<Me | null> {
  const token = (await cookies()).get(config.accessCookie)?.value;
  if (!token) return null;
  const { data } = await me({ client: await apiClient(token) });
  return data ?? null;
}

export function hasRole(user: Me | null, ...roles: Me["grants"][number]["role"][]): boolean {
  return !!user?.grants.some((g) => roles.includes(g.role));
}
