import {
  createApiClient,
  requestBooking,
  requestOtp,
  requestVisit,
  type BookingIn,
  type VisitIn,
} from "@nivasgo/api-client";
import { Headers, Request, Response } from "whatwg-fetch";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { API_URL } from "../src/api";

/**
 * #53: the app sent POST requests with an empty body, so mobile login, Schedule visit and Request to book all
 * failed. React Native's fetch is whatwg-fetch (react-native/Libraries/Network/fetch.js): its Request keeps the
 * body for text() but has no `body` property, and the client's textBodyFetch looked at `body`.
 *
 * These tests put React Native's own Request, Headers and Response in place of Node's, then call the API
 * exactly as the app does (session.tsx and request/[slug].tsx): a client from createApiClient(API_URL) and
 * the generated SDK functions. The fetch underneath records what would go over the wire.
 */
type Sent = { url: string; method: string; body: unknown };

describe("a POST from the app arrives with its body (#53)", () => {
  let sent: Sent[];

  beforeEach(() => {
    sent = [];
    vi.stubGlobal("Request", Request);
    vi.stubGlobal("Headers", Headers);
    vi.stubGlobal("Response", Response);
    vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      sent.push({ url, method: init?.method ?? "GET", body: init?.body });
      return new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } });
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("runs on React Native's Request, which has no `body` property", () => {
    const req = new Request(`${API_URL}/v1/auth/otp/request`, { method: "POST", body: "{}" });
    expect("body" in req).toBe(false);
  });

  it("log in: the code request carries the phone number", async () => {
    await requestOtp({
      client: createApiClient(API_URL),
      body: { phone: "+919000019997", language: "en" },
    });
    expect(sent).toEqual([
      {
        url: `${API_URL}/v1/auth/otp/request`,
        method: "POST",
        body: JSON.stringify({ phone: "+919000019997", language: "en" }),
      },
    ]);
  });

  it("Schedule visit and Request to book (logged in) carry their bodies", async () => {
    const client = createApiClient(API_URL, undefined, "access-token");
    const visit: VisitIn = {
      property_id: "00000000-0000-4000-8000-000000000001",
      slot_at: "2026-12-05T12:30:00Z",
      mode: "in_person",
      note: null,
    };
    const booking: BookingIn = {
      property_id: "00000000-0000-4000-8000-000000000001",
      sharing: 2,
      ac: true,
      attached_bath: true,
      move_in_date: "2026-12-10",
      stay_months: 6,
      occupation: null,
      share_consent: true,
    };
    await requestVisit({ client, body: visit });
    await requestBooking({ client, body: booking });
    expect(sent.map((s) => [s.method, s.body])).toEqual([
      ["POST", JSON.stringify(visit)],
      ["POST", JSON.stringify(booking)],
    ]);
  });

  it("a GET still goes without a body", async () => {
    await createApiClient(API_URL).get({ url: "/v1/health" });
    expect(sent).toEqual([{ url: `${API_URL}/v1/health`, method: "GET", body: undefined }]);
  });
});
