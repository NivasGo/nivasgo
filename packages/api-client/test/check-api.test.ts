import { describe, expect, it } from "vitest";
import { checkApi } from "../src";

const fakeFetch =
  (status: number, body: unknown): typeof fetch =>
  async (input) => {
    const url = input instanceof Request ? input.url : String(input);
    expect(url).toBe("http://api.test/v1/health");
    return new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  };

describe("checkApi (GET /v1/health through the generated client)", () => {
  it("is connected when the API and its database are up", async () => {
    const status = await checkApi("http://api.test", {
      fetch: fakeFetch(200, { status: "ok", version: "0.1.0", database: "ok" }),
    });
    expect(status).toEqual({ state: "connected", version: "0.1.0" });
  });

  it("is unreachable when the database is down", async () => {
    const status = await checkApi("http://api.test", {
      fetch: fakeFetch(200, { status: "ok", version: "0.1.0", database: "unavailable" }),
    });
    expect(status).toEqual({ state: "unreachable", reason: "database unavailable" });
  });

  it("never throws on network errors", async () => {
    const failing: typeof fetch = async () => {
      throw new TypeError("fetch failed");
    };
    expect(await checkApi("http://api.test", { fetch: failing })).toEqual({
      state: "unreachable",
      reason: "TypeError",
    });
  });
});
