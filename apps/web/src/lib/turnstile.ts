import "server-only";

/**
 * The Turnstile site key for the widget (TURNSTILE_SITE_KEY, read per request). Unset: Cloudflare's "always
 * passes" test key, for dev and CI. The API holds the secret and refuses the test secrets in production.
 */
export function turnstileSiteKey(): string {
  return process.env.TURNSTILE_SITE_KEY || "1x00000000000000000000AA";
}
