import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Guard for "no `unknown` in the generated client": every request/response type must be concrete.
// The API side has the matching check (apps/api/tests/test_api_contract.py).
const types = readFileSync(new URL("../src/gen/types.gen.ts", import.meta.url), "utf8");

describe("generated API types", () => {
  it("contain no `unknown` (every response and error is typed)", () => {
    const offending = types
      .split("\n")
      .map((line, i) => ({ line: line.trim(), n: i + 1 }))
      .filter(({ line }) => !/^(\/\/|\/?\*)/.test(line)) // doc comments may say "unknown"
      .filter(({ line }) => /\bunknown\b/.test(line));
    expect(offending, offending.map((o) => `types.gen.ts:${o.n} ${o.line}`).join("\n")).toEqual([]);
  });

  it("type errors as RFC 9457 problems with a stable code", () => {
    expect(types).toMatch(/export type Problem = \{[\s\S]*?code: string;/);
  });
});
