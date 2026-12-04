// Load balancer and host health checks. They don't come through Cloudflare, so this is the one path the
// origin check lets through (packages/web-session/src/visitor-ip.ts: ORIGIN_EXEMPT_PATHS). Says nothing else.
export const dynamic = "force-dynamic";

export function GET(): Response {
  return new Response("ok", {
    headers: { "Cache-Control": "no-store", "Content-Type": "text/plain" },
  });
}
