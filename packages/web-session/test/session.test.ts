import { describe, expect, it } from "vitest";
import { ADMIN_SESSION, WEB_SESSION, cookieOptions } from "../src/config";
import { accessTokenExpiry, needsRefresh } from "../src/jwt";

const jwt = (payload: object) =>
  ["eyJhbGciOiJIUzI1NiJ9", Buffer.from(JSON.stringify(payload)).toString("base64url"), "sig"].join(
    ".",
  );

describe("session cookies", () => {
  it("admin and web never share cookie names; admin is SameSite=Strict", () => {
    expect(ADMIN_SESSION.accessCookie).not.toBe(WEB_SESSION.accessCookie);
    expect(ADMIN_SESSION.refreshCookie).not.toBe(WEB_SESSION.refreshCookie);
    expect(ADMIN_SESSION.sameSite).toBe("strict");
    expect(WEB_SESSION.sameSite).toBe("lax");
  });

  it("are httpOnly and Secure by default", () => {
    const opts = cookieOptions(WEB_SESSION, "2030-01-01T00:00:00Z");
    expect(opts).toMatchObject({ httpOnly: true, secure: true, sameSite: "lax", path: "/" });
  });
});

describe("access token expiry", () => {
  it("reads exp without verifying and refreshes 60 s early", () => {
    const now = 1_800_000_000_000;
    expect(accessTokenExpiry(jwt({ exp: 1_800_000_100 }))).toBe(1_800_000_100_000);
    expect(needsRefresh(jwt({ exp: 1_800_000_100 }), now)).toBe(false); // 100 s left
    expect(needsRefresh(jwt({ exp: 1_800_000_030 }), now)).toBe(true); // 30 s left
    expect(needsRefresh(undefined, now)).toBe(true);
    expect(needsRefresh("garbage", now)).toBe(true);
  });
});
