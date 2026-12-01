import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { tokens } from "../src";

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

describe("ui-tokens", () => {
  it("matches the mandatory values in docs/design/README.md", () => {
    expect(tokens.color["teal-700"]).toBe("#0F5C55");
    expect(tokens.color["available"]).toBe("#1F7A45");
    expect(tokens.color["danger"]).toBe("#B42318");
    expect(tokens.fontSize.body.size).toBe(14);
    expect(tokens.radius.control).toBe(8);
    expect(tokens.radius.chip).toBe(999);
  });

  it("never sets a font size below 11px", () => {
    for (const { size } of Object.values(tokens.fontSize)) expect(size).toBeGreaterThanOrEqual(11);
  });

  it("generated files are in sync with tokens.json", () => {
    const before = [read("../src/generated/theme.css"), read("../src/generated/tokens.ts")];
    execFileSync(process.execPath, [
      fileURLToPath(new URL("../scripts/generate.mjs", import.meta.url)),
    ]);
    expect([read("../src/generated/theme.css"), read("../src/generated/tokens.ts")]).toEqual(
      before,
    );
  });
});
