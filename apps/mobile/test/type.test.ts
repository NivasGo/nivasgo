import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { tokens } from "@nivasgo/ui-tokens";
import { describe, expect, it } from "vitest";
import { TELUGU_MIN, TEXT_SCALING, font, scaledSize } from "../src/type-core";

const roles = Object.keys(tokens.type) as (keyof typeof tokens.type)[];

describe("app type scale", () => {
  it("uses the phone sizes of the type scale, with the self-hosted fonts", () => {
    expect(font("en", "regular", "body")).toMatchObject({
      fontFamily: "InstrumentSans-Regular",
      fontSize: 16,
    });
    expect(font("en", "regular", "h2")).toMatchObject({
      fontFamily: "AnekLatin-SemiBold108",
      fontSize: 24,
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

  it("follows the phone's font-size setting, up to 1.3x", () => {
    expect(TEXT_SCALING).toEqual({ allowFontScaling: true, maxFontSizeMultiplier: 1.3 });
    // Smallest setting (0.85): body text still at least 13px; largest (2.0): capped at 1.3x.
    expect(scaledSize("body", 0.85)).toBeGreaterThanOrEqual(13);
    expect(scaledSize("label", 1)).toBe(13);
    expect(scaledSize("body", 2)).toBeCloseTo(20.8);
    expect(scaledSize("display", 2)).toBeLessThanOrEqual(44.2);
  });

  it("at the largest setting, a heading still fits the smallest phone (360dp) and the largest (430dp)", () => {
    // About 0.55em per Latin character in Anek Latin SemiBold; 16dp gutters each side.
    for (const width of [360, 430]) {
      const room = width - 2 * tokens.layout.gutterMobile;
      for (const role of ["display", "h1", "h2"] as const) {
        const perLine = Math.floor(room / (scaledSize(role, 2) * 0.55));
        // The longest single word on the app's screens ("accommodation", 13 letters) never breaks.
        expect(perLine, `${role} at ${width}dp`).toBeGreaterThanOrEqual(13);
      }
    }
  });

  it("every Text and TextInput in the app follows the font-size setting", () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const f of readdirSync(dir)) {
        const p = join(dir, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.tsx$/.test(f)) files.push(p);
      }
    };
    for (const d of ["src", "app"]) walk(join(__dirname, "..", d));
    const missing = files.flatMap((f) =>
      [
        ...readFileSync(f, "utf8").matchAll(
          /<(Text|TextInput)(?=[\s>])(?!\s+\{\.\.\.TEXT_SCALING\})/g,
        ),
      ].map((m) => `${f}: <${m[1]}>`),
    );
    expect(missing).toEqual([]);
  });
});
