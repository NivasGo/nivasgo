import { describe, expect, it } from "vitest";
import { appPathFor, loginHrefFor, safeReturnPath, webHostOf } from "../src/links";

const host = "nivasgo.in";
const id = "0f8fad5b-d9cb-469f-a165-70867728950e";

describe("deep links", () => {
  it("maps web links on our domain to app screens", () => {
    expect(appPathFor({ url: `https://nivasgo.in/bookings?id=${id}` }, host)).toBe(
      `/bookings?id=${id}`,
    );
    expect(appPathFor({ url: "https://nivasgo.in/listing/sri-sai-ladies-hostel" }, host)).toBe(
      "/listing/sri-sai-ladies-hostel",
    );
    expect(appPathFor({ url: "https://nivasgo.in/pg/hyderabad/sri-sai" }, host)).toBe(
      "/listing/sri-sai",
    );
    expect(appPathFor({ url: "https://nivasgo.in/owner/requests" }, host)).toBe("/owner/requests");
    expect(
      appPathFor({ url: "https://nivasgo.in/payment/ng_0123456789abcdef01234567" }, host),
    ).toBe("/payment/ng_0123456789abcdef01234567");
    expect(appPathFor({ url: "/owner" }, host)).toBe("/owner");
  });

  it("opens an invite link in the app, and nothing that only looks like one", () => {
    const token = "k".repeat(43); // the shape of an invite token (not a real one)
    expect(appPathFor({ url: `https://nivasgo.in/i/${token}` }, host)).toBe(`/invite/${token}`);
    expect(appPathFor({ url: "https://nivasgo.in/i/short" }, host)).toBe("/");
    expect(appPathFor({ url: `https://evil.example/i/${token}` }, host)).toBeNull();
    expect(safeReturnPath(`/invite/${token}`)).toBe(`/invite/${token}`);
    expect(safeReturnPath("/invite/short")).toBeNull();
  });

  it("opens the emailed reset link in the app's Reset password screen, never another host's", () => {
    const token = "r".repeat(43); // the shape of a reset token (not a real one)
    expect(appPathFor({ url: `https://nivasgo.in/reset-password?token=${token}` }, host)).toBe(
      `/reset-password?token=${token}`,
    );
    // A malformed token still lands on the screen, which says the link is invalid.
    expect(appPathFor({ url: "https://nivasgo.in/reset-password?token=a%20b" }, host)).toBe(
      "/reset-password",
    );
    expect(appPathFor({ url: "https://nivasgo.in/forgot-password" }, host)).toBe(
      "/forgot-password",
    );
    expect(
      appPathFor({ url: `https://evil.example/reset-password?token=${token}` }, host),
    ).toBeNull();
  });

  it("opens a resident's pay link in the app, and nothing that only looks like one", () => {
    const token = "t".repeat(22); // the shape of a pay-link token (not a real one)
    expect(appPathFor({ url: `https://nivasgo.in/pay/${token}?lang=te` }, host)).toBe(
      `/pay/${token}`,
    );
    expect(appPathFor({ url: `https://nivasgo.in/pay/${token}/upi?lang=te` }, host)).toBe(
      `/pay/${token}`,
    );
    expect(appPathFor({ url: "https://nivasgo.in/pay/short" }, host)).toBe("/");
    expect(appPathFor({ url: "https://nivasgo.in/pay/PY-ABCDEF" }, host)).toBe("/");
    expect(appPathFor({ url: `https://evil.example/pay/${token}` }, host)).toBeNull();
  });

  it("opens the owner's request from Accept / Decline in a message, nothing else", () => {
    expect(
      appPathFor({ url: `https://nivasgo.in/owner/requests?booking=${id}&reply=accept` }, host),
    ).toBe(`/owner/requests?booking=${id}&reply=accept`);
    expect(
      appPathFor({ url: `https://nivasgo.in/owner/requests?booking=${id}&reply=decline` }, host),
    ).toBe(`/owner/requests?booking=${id}&reply=decline`);
    expect(
      appPathFor({ url: `https://nivasgo.in/owner/requests?booking=${id}&reply=pay` }, host),
    ).toBe(`/owner/requests?booking=${id}`); // an unknown reply opens the request, no sheet
    expect(
      appPathFor({ url: "https://nivasgo.in/owner/requests?booking=BK-7KQ4XM&reply=accept" }, host),
    ).toBe("/owner/requests");
  });

  it("a push or an SMS link opens the request itself", () => {
    expect(appPathFor({ url: `https://nivasgo.in/owner/requests?booking=${id}` }, host)).toBe(
      `/owner/requests?booking=${id}`,
    );
  });

  it("the short link in an SMS or push opens through its code", () => {
    expect(appPathFor({ url: "https://nivasgo.in/r/KX7M2QPA" }, host)).toBe(
      "/owner/link?code=KX7M2QPA",
    );
    expect(appPathFor({ url: "https://nivasgo.in/r/kx7m2qpa" }, host)).toBe(
      "/owner/link?code=KX7M2QPA",
    );
    expect(appPathFor({ url: "https://nivasgo.in/r/BAD" }, host)).toBe("/owner/requests");
    const href = loginHrefFor("/owner/link", { code: "KX7M2QPA" });
    expect(safeReturnPath(decodeURIComponent(href.split("next=")[1] ?? ""))).toBe(
      "/owner/link?code=KX7M2QPA",
    );
  });

  it("a logged-out owner logs in and returns to the request with the sheet open", () => {
    const href = loginHrefFor("/owner/requests", { booking: id, reply: "accept" });
    expect(href).toBe(
      `/login?next=${encodeURIComponent(`/owner/requests?booking=${id}&reply=accept`)}`,
    );
    const next = decodeURIComponent(href.split("next=")[1] ?? "");
    expect(safeReturnPath(next)).toBe(`/owner/requests?booking=${id}&reply=accept`);
    // Plain owner screens come back too; anything else never does.
    expect(loginHrefFor("/owner/rent")).toBe("/login?next=%2Fowner%2Frent");
    expect(safeReturnPath("https://evil.example/owner")).toBeNull();
    expect(safeReturnPath("//evil.example")).toBeNull();
    expect(safeReturnPath("/account")).toBeNull();
    expect(safeReturnPath(undefined)).toBeNull();
  });

  it("maps message links with a readable booking or visit reference", () => {
    expect(appPathFor({ url: "https://nivasgo.in/bookings?ref=BK-7KQ4XM" }, host)).toBe(
      "/bookings?ref=BK-7KQ4XM",
    );
    expect(appPathFor({ url: "nivasgo://bookings?ref=VS-23AB9Z" }, host)).toBe(
      "/bookings?ref=VS-23AB9Z",
    );
    // 0, O, 1 and I are never in a reference; a payment reference (PY-) opens nothing here.
    expect(appPathFor({ url: "https://nivasgo.in/bookings?ref=BK-0O1I00" }, host)).toBe(
      "/bookings",
    );
    expect(appPathFor({ url: "https://nivasgo.in/bookings?ref=PY-7KQ4XM" }, host)).toBe(
      "/bookings",
    );
  });

  it("accepts the app scheme", () => {
    expect(appPathFor({ url: `nivasgo://bookings?id=${id}` }, host)).toBe(`/bookings?id=${id}`);
    expect(appPathFor({ url: "nivasgo://owner/requests" }, host)).toBe("/owner/requests");
  });

  it("drops malformed ids and never follows other hosts", () => {
    expect(appPathFor({ url: "https://nivasgo.in/bookings?id=../../x" }, host)).toBe("/bookings");
    expect(appPathFor({ url: "https://nivasgo.in/listing/BAD SLUG" }, host)).toBe("/");
    expect(appPathFor({ url: "https://evil.example/owner/requests" }, host)).toBeNull();
    expect(appPathFor({ url: "javascript:alert(1)" }, host)).toBeNull();
    expect(appPathFor({ url: "https://nivasgo.in.evil.example/bookings" }, host)).toBeNull();
  });

  it("opens the right place for a push without a link", () => {
    expect(appPathFor({ event: "booking.requested" }, host)).toBe("/owner/requests");
    expect(appPathFor({ event: "booking.declined" }, host)).toBe("/bookings");
    expect(appPathFor({ event: "review.new" }, host)).toBe("/owner/reviews");
    expect(appPathFor({ url: "https://evil.example/x", event: "visit.requested" }, host)).toBe(
      "/owner/requests",
    );
  });

  it("reads the web host", () => {
    expect(webHostOf("https://nivasgo.in")).toBe("nivasgo.in");
    expect(webHostOf("http://192.168.1.5:3100/")).toBe("192.168.1.5:3100");
    expect(webHostOf(undefined)).toBeNull();
  });
});
