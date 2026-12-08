import { NextRequest } from "next/server";
import { afterEach, describe, expect, it } from "vitest";
import { createSessionProxy } from "../src/proxy";
import { WEB_SESSION } from "../src/config";
import {
  forwardFor,
  ipSource,
  originAuthorized,
  originConfigProblems,
  parseCidrs,
  visitorIpFrom,
} from "../src/visitor-ip";

const h = (values: Record<string, string>) => new Headers(values);
const SECRET = "s".repeat(48);
const cloudflare = { ORIGIN_SHARED_SECRET: SECRET };
const OURS = "127.0.0.0/8,::1/128,10.0.0.0/8,2001:db8::/32";

describe("behind Cloudflare (ORIGIN_SHARED_SECRET set)", () => {
  afterEach(() => {
    delete process.env.ORIGIN_SHARED_SECRET;
  });

  it("answers 403 to a request without the secret, before anything else", async () => {
    process.env.ORIGIN_SHARED_SECRET = SECRET;
    const proxy = createSessionProxy(WEB_SESSION, "web");
    const bare = await proxy(new NextRequest("https://nivasgo.example/login"));
    expect(bare.status).toBe(403);
    const wrong = await proxy(
      new NextRequest("https://nivasgo.example/login", {
        headers: { "x-origin-auth": "s".repeat(47) + "x", "cf-connecting-ip": "203.0.113.9" },
      }),
    );
    expect(wrong.status).toBe(403);
    const right = await proxy(
      new NextRequest("https://nivasgo.example/login", { headers: { "x-origin-auth": SECRET } }),
    );
    expect(right.status).toBe(200);
    // Health checks come from the load balancer, never through Cloudflare.
    expect((await proxy(new NextRequest("https://nivasgo.example/healthz"))).status).toBe(200);
  });

  it("with the right secret, CF-Connecting-IP is the visitor", () => {
    const headers = h({
      "x-origin-auth": SECRET,
      "cf-connecting-ip": "203.0.113.9",
      "x-forwarded-for": "1.2.3.4",
    });
    expect(ipSource(cloudflare)).toBe("cloudflare");
    expect(visitorIpFrom(headers, cloudflare)).toBe("203.0.113.9");
  });

  it("ignores a forged CF-Connecting-IP without the secret", () => {
    expect(originAuthorized(h({ "cf-connecting-ip": "203.0.113.9" }), cloudflare)).toBe(false);
    expect(visitorIpFrom(h({ "cf-connecting-ip": "203.0.113.9" }), cloudflare)).toBeNull();
    const wrong = h({ "x-origin-auth": "guess", "cf-connecting-ip": "203.0.113.9" });
    expect(visitorIpFrom(wrong, cloudflare)).toBeNull();
  });

  it("production and staging refuse to start without a long secret", () => {
    expect(originConfigProblems({ APP_ENV: "production" })).toHaveLength(1);
    expect(
      originConfigProblems({ APP_ENV: "staging", ORIGIN_SHARED_SECRET: "short" }),
    ).toHaveLength(1);
    expect(originConfigProblems({ APP_ENV: "production", ORIGIN_SHARED_SECRET: SECRET })).toEqual(
      [],
    );
    expect(originConfigProblems({ APP_ENV: "development" })).toEqual([]);
  });
});

describe("without Cloudflare", () => {
  it("dev and CI: a visitor-set X-Forwarded-For never becomes the key", () => {
    // Next keeps a visitor's own X-Forwarded-For when nothing sits in front of it, so none of it is
    // believed: nothing is forwarded and the API keys the request by this server's address.
    const dev = {};
    expect(ipSource(dev)).toBe("none");
    expect(visitorIpFrom(h({ "x-forwarded-for": "6.6.6.6" }), dev)).toBeNull();
    expect(visitorIpFrom(h({ "x-forwarded-for": "6.6.6.6, 7.7.7.7" }), dev)).toBeNull();
    expect(originAuthorized(h({}), dev)).toBe(true); // no secret configured: no origin check
  });

  it("a proxy in front: the right-most address that is not ours, never the first", () => {
    const env = { CLIENT_IP_SOURCE: "forwarded", TRUSTED_PROXY_CIDRS: OURS };
    const xff = (v: string) => visitorIpFrom(h({ "x-forwarded-for": v }), env);
    expect(xff("198.51.100.7, 10.0.0.1")).toBe("198.51.100.7");
    expect(xff("6.6.6.6, 198.51.100.7, 10.0.0.1")).toBe("198.51.100.7"); // a forged first hop changes nothing
    expect(xff("198.51.100.7")).toBe("198.51.100.7");
    expect(xff("2001:db8::5, 2400:cb00::1, ::1")).toBe("2400:cb00::1");
    expect(xff("10.0.0.2, 127.0.0.1")).toBeNull(); // only our own proxies
    expect(xff("evil; DROP, 10.0.0.1")).toBeNull(); // malformed: don't guess
  });

  it("parses IPv4 and IPv6 ranges", () => {
    expect(parseCidrs("10.0.0.0/8, ::1/128, bad, 1.2.3.4/40")).toHaveLength(2);
  });

  it("forwards nothing that is not an address", () => {
    expect(forwardFor(null)).toEqual({});
    expect(forwardFor("203.0.113.9")).toEqual({ "X-Forwarded-For": "203.0.113.9" });
  });
});

describe("ORIGIN_CHECK=off (no Cloudflare in front, docs/adr/0033)", () => {
  const off = { ORIGIN_CHECK: "off", APP_ENV: "production", TRUSTED_PROXY_CIDRS: OURS };

  it("needs no origin secret and lets every request through", () => {
    expect(originAuthorized(h({}), { ...off, ORIGIN_SHARED_SECRET: SECRET })).toBe(true);
    expect(originConfigProblems(off)).toEqual([]);
  });

  it("still insists on the proxy network, and reads the visitor from X-Forwarded-For", () => {
    expect(originConfigProblems({ ORIGIN_CHECK: "off", APP_ENV: "production" })).toHaveLength(1);
    expect(ipSource({ ...off, ORIGIN_SHARED_SECRET: SECRET })).toBe("forwarded");
    expect(visitorIpFrom(h({ "x-forwarded-for": "203.0.113.9" }), off)).toBe("203.0.113.9");
  });

  it("anything but 'off' keeps the check on", () => {
    expect(originConfigProblems({ APP_ENV: "production", ORIGIN_CHECK: "on" })).toHaveLength(1);
  });
});
