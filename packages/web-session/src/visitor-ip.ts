/**
 * The visitor's IP, forwarded to the API as X-Forwarded-For so its per-IP rate limits (login, codes, password
 * reset, contact forms) apply per visitor instead of to everyone behind this server.
 *
 * Which incoming header to read is configuration, CLIENT_IP_HEADER:
 *   - production/staging: "cf-connecting-ip". Cloudflare always overwrites it and the load balancer accepts
 *     only Cloudflare, so a visitor cannot choose it (set by Terraform).
 *   - local dev and CI (unset): the first X-Forwarded-For address, which Next fills from the socket.
 * The API believes the header only from TRUSTED_PROXY_CIDRS (our servers), never from visitors directly.
 * This file has no Next imports, so the proxy (middleware) and tests can use it.
 */
const IP_CHARS = /^[0-9A-Fa-f:.]{2,45}$/;

export function visitorIpFrom(headers: { get(name: string): string | null }): string | null {
  const name = (process.env.CLIENT_IP_HEADER || "x-forwarded-for").toLowerCase();
  const first = (headers.get(name) ?? "").split(",")[0]?.trim() ?? "";
  return IP_CHARS.test(first) && /[.:]/.test(first) ? first : null;
}

/** Headers to add to a server-side API call made for this visitor (empty when unknown). */
export function forwardFor(ip: string | null): Record<string, string> {
  return ip ? { "X-Forwarded-For": ip } : {};
}
