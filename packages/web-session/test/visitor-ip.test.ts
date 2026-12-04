import { afterEach, describe, expect, it } from "vitest";
import { forwardFor, visitorIpFrom } from "../src/visitor-ip";

const h = (values: Record<string, string>) => new Headers(values);

describe("visitorIpFrom", () => {
  afterEach(() => {
    delete process.env.CLIENT_IP_HEADER;
  });

  it("uses the first X-Forwarded-For address by default (local dev and CI)", () => {
    expect(visitorIpFrom(h({ "x-forwarded-for": "198.51.100.7, 10.0.0.1" }))).toBe("198.51.100.7");
    expect(visitorIpFrom(h({ "x-forwarded-for": "::1" }))).toBe("::1");
  });

  it("uses CF-Connecting-IP when configured, ignoring a visitor's own X-Forwarded-For", () => {
    process.env.CLIENT_IP_HEADER = "cf-connecting-ip";
    const headers = h({ "cf-connecting-ip": "203.0.113.9", "x-forwarded-for": "1.2.3.4" });
    expect(visitorIpFrom(headers)).toBe("203.0.113.9");
    expect(visitorIpFrom(h({ "x-forwarded-for": "1.2.3.4" }))).toBeNull();
  });

  it("forwards nothing that is not an address", () => {
    expect(visitorIpFrom(h({ "x-forwarded-for": "evil; DROP" }))).toBeNull();
    expect(visitorIpFrom(h({}))).toBeNull();
    expect(forwardFor(null)).toEqual({});
    expect(forwardFor("203.0.113.9")).toEqual({ "X-Forwarded-For": "203.0.113.9" });
  });
});
