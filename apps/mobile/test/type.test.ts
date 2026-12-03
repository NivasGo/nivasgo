import { tokens } from "@nivasgo/ui-tokens";
import { describe, expect, it } from "vitest";
import { TELUGU_MIN, font } from "../src/type-core";

const roles = Object.keys(tokens.type) as (keyof typeof tokens.type)[];

describe("app type scale", () => {
  it("uses the phone sizes of the type scale, with the self-hosted fonts", () => {
    expect(font("en", "regular", "body")).toMatchObject({
      fontFamily: "InstrumentSans-Regular",
      fontSize: 16,
    });
    expect(font("en", "regular", "h2")).toMatchObject({
      fontFamily: "AnekLatin-SemiBold108",
      fontSize: 26,
    });
    expect(font("en", "regular", "label").fontFamily).toBe("InstrumentSans-SemiBold");
  });

  it("Telugu: Anek Telugu, body 16px, never below 14px, room for vowel signs", () => {
    expect(font("te", "regular", "body")).toMatchObject({
      fontFamily: "AnekTelugu-Regular",
      fontSize: 16,
    });
    for (const role of roles) {
      const f = font("te", "regular", role);
      expect(f.fontFamily, role).toMatch(/^AnekTelugu-/);
      expect(f.fontSize, role).toBeGreaterThanOrEqual(TELUGU_MIN);
      // Line height leaves room above and below for vowel signs (no clipping).
      expect(f.lineHeight / f.fontSize, role).toBeGreaterThanOrEqual(1.35);
    }
  });
});
