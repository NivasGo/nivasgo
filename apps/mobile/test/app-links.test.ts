import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The web paths that open the app must be the same on both platforms (docs/adr/0024): Android's intent filter
 * (linkPaths in app.config.ts, path prefixes) and iOS's apple-app-site-association route (PATHS, patterns).
 * Compared by base path: "/pay/" and "/pay/*" are both "/pay".
 */
const read = (p: string) => readFileSync(resolve(__dirname, p), "utf8");

function arrayLiteral(src: string, name: string): string[] {
  const m = new RegExp(`const ${name} = \\[([^\\]]*)\\]`).exec(src);
  if (!m) throw new Error(`${name} not found`);
  return [...(m[1] ?? "").matchAll(/"([^"]+)"/g)].map((x) => x[1] ?? "");
}

const base = (p: string) => p.replace(/\/\*$/, "").replace(/\/$/, "");

const android = arrayLiteral(read("../app.config.ts"), "linkPaths");
const ios = arrayLiteral(
  read("../../web/src/app/.well-known/apple-app-site-association/route.ts"),
  "PATHS",
);

describe("app links", () => {
  it("claims the same paths on Android and iOS", () => {
    expect([...new Set(ios.map(base))].sort()).toEqual([...new Set(android.map(base))].sort());
  });

  it("includes pay links, invites and password reset", () => {
    for (const p of ["/pay", "/i", "/reset-password"]) {
      expect(android.map(base)).toContain(p);
      expect(ios.map(base)).toContain(p);
    }
  });

  it("never claims /payment (the checkout stays in the browser)", () => {
    expect([...android, ...ios].some((p) => p.startsWith("/payment"))).toBe(false);
  });
});
