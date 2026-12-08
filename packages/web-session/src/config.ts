export type SessionConfig = {
  /** Cookie holding the 15-minute access token. */
  accessCookie: string;
  /** Cookie holding the rotating refresh token. */
  refreshCookie: string;
  /** web: "lax" (links from other sites keep you logged in); admin: "strict". */
  sameSite: "lax" | "strict";
  /** API client name recorded on the session. */
  client: "web" | "admin";
  /** Long-lived random device id, sent as X-Device-Id at login ("New device logged in" notices). */
  deviceCookie: string;
};

export const WEB_SESSION: SessionConfig = {
  accessCookie: "ng_at",
  refreshCookie: "ng_rt",
  sameSite: "lax",
  client: "web",
  deviceCookie: "ng_dev",
};

/** Different names and SameSite=Strict: an admin session can never ride on the public site. */
export const ADMIN_SESSION: SessionConfig = {
  accessCookie: "nga_at",
  refreshCookie: "nga_rt",
  sameSite: "strict",
  client: "admin",
  deviceCookie: "nga_dev",
};

export function apiUrl(): string {
  return process.env.API_URL ?? "http://localhost:8000";
}

/**
 * Headers for every call this server makes to the API. Behind Cloudflare the API answers 403 to a request
 * without X-Origin-Auth (apps/api/app/origin.py), so our own server-side calls carry the same secret
 * Cloudflare adds. Server-only: the secret never reaches a browser.
 */
export function apiHeaders(
  extra: Record<string, string> = {},
  env: Record<string, string | undefined> = process.env,
): Record<string, string> {
  const secret = env.ORIGIN_CHECK === "off" ? undefined : env.ORIGIN_SHARED_SECRET;
  return { ...(secret ? { "x-origin-auth": secret } : {}), ...extra };
}

/** Secure cookies by default; COOKIE_SECURE=false only for plain-http setups other than localhost. */
export function cookieOptions(config: SessionConfig, expiresAt: string | Date) {
  const expires = new Date(expiresAt);
  return {
    httpOnly: true,
    secure: process.env.COOKIE_SECURE !== "false",
    sameSite: config.sameSite,
    path: "/",
    expires,
  } as const;
}
