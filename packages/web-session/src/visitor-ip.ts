/**
 * The visitor's IP, forwarded to the API as X-Forwarded-For so its per-IP rate limits (login, codes, password
 * reset, contact forms) apply per visitor instead of to everyone behind this server. And the origin check that
 * makes the Cloudflare header trustworthy.
 *
 * Where the visitor IP comes from:
 *   - "cloudflare" (production/staging: ORIGIN_SHARED_SECRET is set). Cloudflare adds
 *     `X-Origin-Auth: <ORIGIN_SHARED_SECRET>` to every request (a Transform Rule, infra/terraform/modules/edge),
 *     and the proxy answers 403 to any request without it, so nobody can reach the app around Cloudflare
 *     (on Railway the service's own domain is public). Only then is CF-Connecting-IP read.
 *   - "forwarded" (CLIENT_IP_SOURCE=forwarded, no Cloudflare but a proxy in front that appends to
 *     X-Forwarded-For): the right-most address that is not one of our proxies (TRUSTED_PROXY_CIDRS). A
 *     visitor can only prepend to the header, never change its right end.
 *   - "none" (local dev and CI, the default): nothing in front of Next, and Next keeps a visitor's own
 *     X-Forwarded-For as it is, so no address in it can be trusted. No visitor IP is forwarded; the API keys
 *     the request by this server's address, which a visitor cannot change.
 * The API believes X-Forwarded-For only from its own TRUSTED_PROXY_CIDRS (apps/api/app/auth.py: client_ip).
 * Local dev therefore differs from production on purpose: docs/runbooks/local-dev-windows.md section 9.
 * This file has no Next imports, so the proxy (middleware), instrumentation and tests can use it.
 */
type Env = Record<string, string | undefined>;
type HeaderBag = { get(name: string): string | null };

export const ORIGIN_AUTH_HEADER = "x-origin-auth";
/** Health checks come from the load balancer or the host, never through Cloudflare. */
export const ORIGIN_EXEMPT_PATHS = ["/healthz"];
const MIN_SECRET_LENGTH = 32;

export type IpSource = "cloudflare" | "forwarded" | "none";

/**
 * ORIGIN_CHECK=off: no Cloudflare in front (the AWS boxes, docs/adr/0033). Caddy is the only proxy; it replaces
 * X-Forwarded-For with the visitor's address, so the "forwarded" source applies and no secret is needed.
 */
export function originCheckOff(env: Env = process.env): boolean {
  return env.ORIGIN_CHECK === "off";
}

export function ipSource(env: Env = process.env): IpSource {
  if (originCheckOff(env)) return "forwarded";
  if (env.ORIGIN_SHARED_SECRET) return "cloudflare";
  return env.CLIENT_IP_SOURCE === "forwarded" ? "forwarded" : "none";
}

/** Constant-time string comparison (no early exit on the first differing character). */
function sameSecret(given: string, expected: string): boolean {
  let diff = given.length ^ expected.length;
  for (let i = 0; i < expected.length; i++) {
    diff |= (given.charCodeAt(i % Math.max(given.length, 1)) || 0) ^ expected.charCodeAt(i);
  }
  return diff === 0;
}

/** Whether this request came through Cloudflare (always true when no origin secret is configured). */
export function originAuthorized(headers: HeaderBag, env: Env = process.env, path = ""): boolean {
  const secret = env.ORIGIN_SHARED_SECRET;
  if (originCheckOff(env) || !secret || ORIGIN_EXEMPT_PATHS.includes(path)) return true;
  return sameSecret(headers.get(ORIGIN_AUTH_HEADER) ?? "", secret);
}

/** Problems that stop a production or staging server from starting (instrumentation.ts). */
export function originConfigProblems(env: Env = process.env): string[] {
  if (env.APP_ENV !== "production" && env.APP_ENV !== "staging") return [];
  if (originCheckOff(env)) {
    // Without Cloudflare the visitor's address comes from Caddy's X-Forwarded-For: its network must be listed.
    return parseCidrs(env.TRUSTED_PROXY_CIDRS).length > 0
      ? []
      : ["TRUSTED_PROXY_CIDRS must list the proxy network when ORIGIN_CHECK=off"];
  }
  const secret = env.ORIGIN_SHARED_SECRET ?? "";
  if (!secret)
    return ["ORIGIN_SHARED_SECRET must be set (Cloudflare adds it; requests without it get 403)"];
  if (secret.length < MIN_SECRET_LENGTH) {
    return [`ORIGIN_SHARED_SECRET must be at least ${MIN_SECRET_LENGTH} characters`];
  }
  return [];
}

// --- addresses ------------------------------------------------------------------------------------

type Addr = { v: 4 | 6; n: bigint };

function parseIp(raw: string): Addr | null {
  const s = raw.trim();
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(s)) {
    const parts = s.split(".").map(Number);
    if (parts.some((p) => p > 255)) return null;
    return { v: 4, n: parts.reduce((acc, p) => (acc << 8n) + BigInt(p), 0n) };
  }
  if (!/^[0-9A-Fa-f:.]{2,45}$/.test(s) || !s.includes(":")) return null;
  const v4tail = /(\d{1,3}(\.\d{1,3}){3})$/.exec(s);
  let text = s;
  if (v4tail) {
    const tail = parseIp(v4tail[1]!);
    if (!tail) return null;
    text = `${s.slice(0, -v4tail[1]!.length)}${(tail.n >> 16n).toString(16)}:${(tail.n & 0xffffn).toString(16)}`;
  }
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null;
  const groups = [...head, ...Array<string>(halves.length === 2 ? missing : 0).fill("0"), ...tail];
  if (groups.some((g) => !/^[0-9A-Fa-f]{1,4}$/.test(g))) return null;
  return { v: 6, n: groups.reduce((acc, g) => (acc << 16n) + BigInt(parseInt(g, 16)), 0n) };
}

type Net = { v: 4 | 6; base: bigint; bits: number };

export function parseCidrs(value: string | undefined): Net[] {
  return (value ?? "")
    .split(",")
    .map((c) => c.trim())
    .filter(Boolean)
    .flatMap((c) => {
      const [ip, len] = c.split("/");
      const addr = parseIp(ip ?? "");
      if (!addr) return [];
      const width = addr.v === 4 ? 32 : 128;
      const bits = len === undefined ? width : Number(len);
      if (!Number.isInteger(bits) || bits < 0 || bits > width) return [];
      return [{ v: addr.v, base: addr.n >> BigInt(width - bits), bits }];
    });
}

function inAny(addr: Addr, nets: Net[]): boolean {
  const width = addr.v === 4 ? 32 : 128;
  return nets.some((n) => n.v === addr.v && addr.n >> BigInt(width - n.bits) === n.base);
}

/** The visitor's IP for this request, or null when it can't be known safely (then nothing is forwarded). */
export function visitorIpFrom(headers: HeaderBag, env: Env = process.env): string | null {
  const source = ipSource(env);
  if (source === "cloudflare") {
    if (!originAuthorized(headers, env)) return null; // never reached: the proxy already answered 403
    const ip = (headers.get("cf-connecting-ip") ?? "").trim();
    return parseIp(ip) ? ip : null;
  }
  if (source === "forwarded") {
    const trusted = parseCidrs(env.TRUSTED_PROXY_CIDRS);
    const hops = (headers.get("x-forwarded-for") ?? "")
      .split(",")
      .map((h) => h.trim())
      .filter(Boolean);
    for (let i = hops.length - 1; i >= 0; i--) {
      const addr = parseIp(hops[i]!);
      if (!addr) return null; // a malformed hop: don't guess
      if (!inAny(addr, trusted)) return hops[i]!;
    }
    return null;
  }
  return null;
}

/** Headers to add to a server-side API call made for this visitor (empty when unknown). */
export function forwardFor(ip: string | null): Record<string, string> {
  return ip ? { "X-Forwarded-For": ip } : {};
}
