/**
 * Reads the `exp` claim of an access token WITHOUT verifying it. Only used to decide when to
 * refresh; the API verifies every token on every request.
 */
export function accessTokenExpiry(token: string): number | null {
  const payload = token.split(".")[1];
  if (!payload) return null;
  try {
    const json = JSON.parse(
      Buffer.from(payload.replaceAll("-", "+").replaceAll("_", "/"), "base64").toString("utf8"),
    ) as { exp?: unknown };
    return typeof json.exp === "number" ? json.exp * 1000 : null;
  } catch {
    return null;
  }
}

/** True when the token is missing, unreadable, or expires within `skewMs`. */
export function needsRefresh(
  token: string | undefined,
  now = Date.now(),
  skewMs = 60_000,
): boolean {
  if (!token) return true;
  const exp = accessTokenExpiry(token);
  return exp === null || exp - now < skewMs;
}
