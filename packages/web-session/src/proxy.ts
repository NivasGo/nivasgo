/**
 * Next.js proxy (formerly middleware): refreshes the access token before pages render.
 *
 * - Access token missing or expiring within 60 s, refresh cookie present -> POST /v1/auth/refresh.
 * - Parallel requests in this process share one refresh (in-flight map), and the API tolerates a
 *   token re-used within 10 s (409 refresh_superseded): neither logs the user out.
 * - Refresh refused (revoked, reused, idle timeout, expired) -> cookies cleared.
 * - API unreachable -> request passes through unchanged (no logout on a network blip).
 * - Every page gets a strict Content-Security-Policy with a fresh nonce (src/csp.ts): set on the request
 *   (Next.js reads the nonce from it for its own scripts; pages can read `x-nonce`) and on the response.
 * - Behind Cloudflare (ORIGIN_SHARED_SECRET set), a request without Cloudflare's X-Origin-Auth header gets
 *   403 before anything else (src/visitor-ip.ts), so nobody reaches the app around Cloudflare.
 * - Private pages (account, owner console, sign-in, pay links; every admin page) get
 *   `X-Robots-Tag: noindex, nofollow`, redirects included (src/csp.ts: isNoindexPath).
 */
import { NextResponse, type NextRequest } from "next/server";
import { createApiClient, problemCode, refresh, type AuthResult } from "@nivasgo/api-client";
import { apiHeaders, apiUrl, cookieOptions, type SessionConfig } from "./config";
import { cspFromEnv, isNoindexPath, newNonce, NOINDEX, type AppKind } from "./csp";
import { needsRefresh } from "./jwt";
import { forwardFor, originAuthorized, visitorIpFrom } from "./visitor-ip";

type Outcome = { kind: "ok"; result: AuthResult } | { kind: "keep" } | { kind: "clear" };

export function createSessionProxy(config: SessionConfig, app: AppKind) {
  const inflight = new Map<string, Promise<Outcome>>();

  async function doRefresh(token: string, ip: string | null): Promise<Outcome> {
    try {
      const { data, error } = await refresh({
        client: createApiClient(apiUrl(), undefined, undefined, apiHeaders(forwardFor(ip))),
        body: { refresh_token: token },
      });
      if (data) return { kind: "ok", result: data };
      const code = problemCode(error);
      return code === "refresh_superseded" || code === "network_error" || code === "rate_limited"
        ? { kind: "keep" }
        : { kind: "clear" };
    } catch {
      return { kind: "keep" };
    }
  }

  return async function proxy(request: NextRequest): Promise<NextResponse> {
    if (!originAuthorized(request.headers, process.env, request.nextUrl.pathname)) {
      return new NextResponse("Forbidden", {
        status: 403,
        headers: { "Cache-Control": "no-store", "Content-Type": "text/plain" },
      });
    }
    const nonce = newNonce();
    const csp = cspFromEnv(app, nonce);
    request.headers.set("x-nonce", nonce);
    request.headers.set("Content-Security-Policy", csp);
    const res = await session(request);
    res.headers.set("Content-Security-Policy", csp);
    // Admin sends it on every response from next.config (securityHeaders); setting it twice would repeat it.
    if (app === "web" && isNoindexPath(app, request.nextUrl.pathname)) {
      res.headers.set("X-Robots-Tag", NOINDEX);
    }
    return res;
  };

  async function session(request: NextRequest): Promise<NextResponse> {
    // Always pass the request headers on, so the nonce reaches the page.
    const pass = () => NextResponse.next({ request: { headers: request.headers } });
    const access = request.cookies.get(config.accessCookie)?.value;
    const refreshToken = request.cookies.get(config.refreshCookie)?.value;
    if (!refreshToken || !needsRefresh(access)) return pass();

    let pending = inflight.get(refreshToken);
    if (!pending) {
      pending = doRefresh(refreshToken, visitorIpFrom(request.headers));
      inflight.set(refreshToken, pending);
      setTimeout(() => inflight.delete(refreshToken), 10_000);
    }
    const outcome = await pending;

    if (outcome.kind === "keep") return pass();
    if (outcome.kind === "clear") {
      request.cookies.delete(config.accessCookie);
      request.cookies.delete(config.refreshCookie);
      const res = pass();
      res.cookies.delete(config.accessCookie);
      res.cookies.delete(config.refreshCookie);
      return res;
    }
    const { result } = outcome;
    // Pass the new access token to this request's rendering, and persist both in the browser.
    request.cookies.set(config.accessCookie, result.access_token);
    request.cookies.set(config.refreshCookie, result.refresh_token);
    const res = pass();
    res.cookies.set(
      config.accessCookie,
      result.access_token,
      cookieOptions(config, result.access_token_expires_at),
    );
    res.cookies.set(
      config.refreshCookie,
      result.refresh_token,
      cookieOptions(config, result.refresh_token_expires_at),
    );
    return res;
  }
}
