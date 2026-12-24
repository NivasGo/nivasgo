import { tokens } from "@nivasgo/ui-tokens";
import { describe, expect, it } from "vitest";
import { TELUGU_MIN, font, fontAtWidth, widthFactor } from "../src/type-core";

const roles = Object.keys(tokens.type) as (keyof typeof tokens.type)[];

describe("type scaled by screen width", () => {
  it("is exactly the token size at the reference width (360dp)", () => {
    for (const role of roles) {
      expect(fontAtWidth(360, "en", "regular", role)).toEqual(font("en", "regular", role));
    }
  });

  it("shrinks on small screens by at most the token minimum factor, never below 13px (14px Telugu, Hindi)", () => {
    expect(widthFactor("h2", 200)).toBe(tokens.appScale.minFactor);
    for (const role of roles) {
      expect(fontAtWidth(300, "en", "regular", role).fontSize, role).toBeGreaterThanOrEqual(13);
      for (const l of ["te", "hi"] as const)
        expect(
          fontAtWidth(300, l, "regular", role).fontSize,
          `${l} ${role}`,
        ).toBeGreaterThanOrEqual(TELUGU_MIN);
    }
    expect(fontAtWidth(300, "en", "regular", "h2").fontSize).toBeLessThan(20);
  });

  it("every role is fluid: grows with width up to its maximum at 1440dp, body and label included", () => {
    for (const role of roles) {
      const sizes = [360, 412, 600, 800, 1440].map(
        (w) => fontAtWidth(w, "en", "regular", role).fontSize,
      );
      expect(sizes, role).toEqual([...sizes].sort((a, b) => a - b));
      expect(sizes.at(-1), role).toBe(Math.round(tokens.type[role].maxSize));
      expect(sizes[0], role).toBe(tokens.type[role].size);
      expect(sizes.at(-1)!, role).toBeGreaterThan(sizes[0]!);
    }
  });

  it("page headings are small: h1 is 24dp on a phone and never above 32dp", () => {
    expect(fontAtWidth(360, "en", "regular", "h1").fontSize).toBe(24);
    expect(fontAtWidth(411, "en", "regular", "h1").fontSize).toBeLessThanOrEqual(26);
    expect(fontAtWidth(1440, "en", "regular", "h1").fontSize).toBe(32);
  });

  it("keeps the line height ratio (Telugu and Hindi headroom for vowel signs)", () => {
    for (const w of [300, 360, 500]) {
      for (const l of ["en", "te", "hi"] as const) {
        const base = font(l, "regular", "h3");
        const f = fontAtWidth(w, l, "regular", "h3");
        expect(f.lineHeight / f.fontSize).toBeGreaterThanOrEqual(
          base.lineHeight / base.fontSize - 0.05,
        );
      }
    }
  });

  it("an unknown width (0) leaves the size alone", () => {
    expect(widthFactor("body", 0)).toBe(1);
  });
});
