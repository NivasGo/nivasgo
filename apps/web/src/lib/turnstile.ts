import "server-only";

/**
 * The Turnstile site key for the widget (TURNSTILE_SITE_KEY, read per request). Unset: Cloudflare's "always
 * passes" test key, for dev and CI. The API holds the secret and refuses the test secrets in production.
 */
export function turnstileSiteKey(): string {
  return process.env.TURNSTILE_SITE_KEY || "1x00000000000000000000AA";
}

/**
 * The site key for sign-up, login and guest requests, or null when TURNSTILE_AUTH=false (the local and e2e
 * stacks, where the API skips the check): then no widget and no Cloudflare script.
 */
export function authSiteKey(): string | null {
  return process.env.TURNSTILE_AUTH === "false" ? null : turnstileSiteKey();
}
