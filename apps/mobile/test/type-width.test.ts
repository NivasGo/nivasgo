import { tokens } from "@nivasgo/ui-tokens";
import { describe, expect, it } from "vitest";
import { FONT_LINE, TELUGU_MIN, font, fontAtWidth, widthFactor } from "../src/type-core";

const roles = Object.keys(tokens.type) as (keyof typeof tokens.type)[];
const PHONES = [320, 360, 375, 402, 440];

describe("type scaled by screen width (app curve)", () => {
  it("is exactly the token size at the reference width (360dp)", () => {
    for (const role of roles) {
      expect(fontAtWidth(360, "en", "regular", role)).toEqual(font("en", "regular", role));
    }
  });

  it("steps up about 8 to 10% by a 440dp phone: body 17 → 18.5", () => {
    expect(fontAtWidth(440, "en", "regular", "body").fontSize).toBe(18.5);
    for (const role of roles) {
      const base = font("en", "regular", role).fontSize;
      const big = fontAtWidth(440, "en", "regular", role).fontSize;
      expect(big / base, role).toBeGreaterThanOrEqual(1.06);
      expect(big / base, role).toBeLessThanOrEqual(1.12);
    }
  });

  it("never shrinks as the width grows, phones through tablets, in every language", () => {
    for (const l of ["en", "te", "hi"] as const)
      for (const role of roles) {
        const sizes = [300, ...PHONES, 600, 768, 1024, 1440].map(
          (w) => fontAtWidth(w, l, "regular", role).fontSize,
        );
        expect(sizes, `${l} ${role}`).toEqual([...sizes].sort((a, b) => a - b));
      }
  });

  it("body text differs between a 375dp and a 440dp phone", () => {
    expect(fontAtWidth(440, "en", "regular", "body").fontSize).toBeGreaterThan(
      fontAtWidth(375, "en", "regular", "body").fontSize,
    );
  });

  it("below 360dp shrinks by at most the token minimum factor, never below 13px (14px Telugu, Hindi)", () => {
    expect(widthFactor("h2", 200)).toBe(tokens.appScale.minFactor);
    for (const role of roles) {
      expect(fontAtWidth(300, "en", "regular", role).fontSize, role).toBeGreaterThanOrEqual(13);
      for (const l of ["te", "hi"] as const)
        expect(
          fontAtWidth(300, l, "regular", role).fontSize,
          `${l} ${role}`,
        ).toBeGreaterThanOrEqual(TELUGU_MIN);
    }
  });

  it("on iOS, Telugu and Hindi lines stay at least the font's own line at every width", () => {
    for (const w of [300, ...PHONES, 768, 1024])
      for (const role of roles) {
        const te = fontAtWidth(w, "te", "regular", role, "ios");
        const hi = fontAtWidth(w, "hi", "regular", role, "ios");
        expect(te.lineHeight, `te ${role}@${w}`).toBeGreaterThanOrEqual(
          te.fontSize * FONT_LINE.telugu,
        );
        expect(hi.lineHeight, `hi ${role}@${w}`).toBeGreaterThanOrEqual(
          hi.fontSize * FONT_LINE.hindi,
        );
      }
  });

  it("keeps the line height ratio at every width", () => {
    for (const w of [300, 360, 440, 800]) {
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
