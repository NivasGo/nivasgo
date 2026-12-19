import { describe, expect, it } from "vitest";
import {
  contentSecurityPolicy,
  isNoindexPath,
  newNonce,
  securityHeaders,
  webRobotsDisallow,
  type CspInput,
} from "../src/csp";

const base: CspInput = {
  nonce: "abc123==",
  app: "web",
  dev: false,
  https: true,
  storageOrigin: "https://acct.r2.cloudflarestorage.com/nivasgo-private?x=1",
  mediaOrigin: "https://media.nivasgo.in/photos",
  mapsProvider: "ola",
};

function directives(csp: string): Map<string, string[]> {
  return new Map(
    csp.split("; ").map((d) => {
      const [k, ...v] = d.split(" ");
      return [k ?? "", v];
    }),
  );
}

describe("content security policy", () => {
  it("allows scripts only by nonce (and what they load), never inline or eval in production", () => {
    const d = directives(contentSecurityPolicy(base));
    expect(d.get("script-src")).toEqual(["'self'", "'nonce-abc123=='", "'strict-dynamic'"]);
    const all = contentSecurityPolicy(base);
    expect(all).not.toContain("'unsafe-eval'");
    expect(d.get("script-src")).not.toContain("'unsafe-inline'");
    expect(d.get("frame-ancestors")).toEqual(["'none'"]);
    expect(d.get("base-uri")).toEqual(["'none'"]);
    expect(d.get("object-src")).toEqual(["'none'"]);
    expect(all).toContain("upgrade-insecure-requests");
  });

  it("lists origins, not URLs, and only the chosen maps provider", () => {
    const d = directives(contentSecurityPolicy(base));
    expect(d.get("connect-src")).toContain("https://acct.r2.cloudflarestorage.com");
    expect(d.get("img-src")).toContain("https://media.nivasgo.in");
    expect(d.get("connect-src")).toContain("https://api.olamaps.io");
    expect(contentSecurityPolicy(base)).not.toContain("googleapis");
    expect(contentSecurityPolicy(base)).not.toContain("?x=1");
  });

  it("google also allows its map controls' stylesheet and font, and only google does", () => {
    const g = directives(contentSecurityPolicy({ ...base, mapsProvider: "google" }));
    expect(g.get("style-src")).toContain("https://fonts.googleapis.com");
    expect(g.get("font-src")).toContain("https://fonts.gstatic.com");
    const o = directives(contentSecurityPolicy(base));
    expect(o.get("style-src")).toEqual(["'self'", "'unsafe-inline'"]);
    expect(o.get("font-src")).toEqual(["'self'", "data:"]);
    const a = directives(contentSecurityPolicy({ ...base, app: "admin", mapsProvider: "google" }));
    expect(a.get("font-src")).toEqual(["'self'", "data:"]);
  });

  it("admin has no gateways and no maps; its only frame is Turnstile on login", () => {
    const csp = contentSecurityPolicy({ ...base, app: "admin" });
    const d = directives(csp);
    expect(d.get("frame-src")).toEqual(["https://challenges.cloudflare.com"]);
    expect(csp).not.toContain("razorpay");
    expect(csp).not.toContain("olamaps");
    expect(d.get("form-action")).toEqual(["'self'"]);
  });

  it("development allows eval and the dev socket, without the https upgrade", () => {
    const csp = contentSecurityPolicy({ ...base, dev: true });
    expect(directives(csp).get("script-src")).toContain("'unsafe-eval'");
    expect(directives(csp).get("connect-src")).toContain("ws:");
    expect(csp).not.toContain("upgrade-insecure-requests");
  });

  it("ignores a malformed origin", () => {
    const csp = contentSecurityPolicy({ ...base, storageOrigin: "not a url" });
    expect(csp).not.toContain("not a url");
  });

  it("makes a different 128-bit nonce each time", () => {
    const a = newNonce();
    expect(atob(a)).toHaveLength(16);
    expect(newNonce()).not.toBe(a);
  });
});

describe("static security headers", () => {
  const get = (app: "web" | "admin", k: string) =>
    securityHeaders(app).find((h) => h.key === k)?.value;

  it("sets HSTS for two years with subdomains and preload", () => {
    expect(get("web", "Strict-Transport-Security")).toBe(
      "max-age=63072000; includeSubDomains; preload",
    );
  });

  it("allows location only on the web app, and no camera or microphone anywhere", () => {
    expect(get("web", "Permissions-Policy")).toContain("geolocation=(self)");
    expect(get("admin", "Permissions-Policy")).toContain("geolocation=()");
    for (const app of ["web", "admin"] as const) {
      expect(get(app, "Permissions-Policy")).toContain("camera=()");
      expect(get(app, "Permissions-Policy")).toContain("microphone=()");
      expect(get(app, "X-Frame-Options")).toBe("DENY");
    }
    expect(get("admin", "X-Robots-Tag")).toBe("noindex, nofollow");
    expect(get("web", "X-Robots-Tag")).toBeUndefined();
  });
});

describe("noindex paths", () => {
  it("covers private web pages, by whole path segment", () => {
    for (const p of [
      "/owner",
      "/owner/payments",
      "/owner/login",
      "/account",
      "/login",
      "/signup",
      "/pay/abc",
      "/payment/ng_123/checkout",
      "/bookings",
      "/reset-password",
      "/listing/sunrise-pg/request",
    ]) {
      expect(isNoindexPath("web", p), p).toBe(true);
    }
    for (const p of [
      "/",
      "/owners",
      "/owners/pricing",
      "/listing/sunrise-pg",
      "/pg/hyderabad",
      "/help",
    ]) {
      expect(isNoindexPath("web", p), p).toBe(false);
    }
  });

  it("covers every admin page, authority pages included", () => {
    expect(isNoindexPath("admin", "/authority/requests")).toBe(true);
    expect(isNoindexPath("admin", "/")).toBe(true);
  });

  it("disallows the same pages in robots.txt without blocking public ones", () => {
    const lines = webRobotsDisallow();
    expect(lines).toEqual(
      expect.arrayContaining(["/owner$", "/owner/", "/account/", "/pay/", "/login$"]),
    );
    expect(lines).not.toContain("/owner"); // a bare prefix would also block the public /owners page
  });
});
