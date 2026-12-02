import { describe, expect, it } from "vitest";
import { createApiClient, passwordLogin, problemCode, textBodyFetch } from "../src";

describe("textBodyFetch", () => {
  it("sends the Request as URL + init with a text body", async () => {
    let seen: { url: string; method?: string; body?: unknown; type?: string | null } | null = null;
    const inner: typeof fetch = async (input, init) => {
      seen = {
        url: String(input),
        method: init?.method,
        body: init?.body,
        type: new Headers(init?.headers).get("content-type"),
      };
      return new Response("{}", { status: 200 });
    };
    const req = new Request("http://api.test/v1/x", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ a: 1 }),
    });
    await textBodyFetch(inner)(req);
    expect(seen).toEqual({
      url: "http://api.test/v1/x",
      method: "POST",
      body: '{"a":1}',
      type: "application/json",
    });
  });

  it("keeps a 401 problem's code (Email or password is incorrect), not network_error", async () => {
    const inner: typeof fetch = async (input, init) => {
      // A stream body here is what made a real 401 fail with "fetch failed" inside Next.
      expect(typeof init?.body).toBe("string");
      expect(String(input)).toBe("http://api.test/v1/auth/password/login");
      return new Response(JSON.stringify({ code: "login_failed", status: 401 }), {
        status: 401,
        headers: { "Content-Type": "application/problem+json" },
      });
    };
    const { error } = await passwordLogin({
      client: createApiClient("http://api.test", inner),
      body: { email: "a@example.com", password: "x", client: "web" },
    });
    expect(problemCode(error)).toBe("login_failed");
  });
});
