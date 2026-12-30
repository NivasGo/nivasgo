import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { tokens } from "@nivasgo/ui-tokens";
import { describe, expect, it } from "vitest";
import {
  ANDROID_TELUGU_FONTS,
  FONT_LINE,
  TELUGU_MIN,
  TEXT_SCALING,
  font,
  fontAtWidth,
  scaledSize,
  type Weight,
} from "../src/type-core";

const roles = Object.keys(tokens.type) as (keyof typeof tokens.type)[];

describe("app type scale", () => {
  it("uses the phone sizes of the type scale, with the self-hosted fonts", () => {
    expect(font("en", "regular", "body")).toMatchObject({
      fontFamily: "Hind-Regular",
      fontSize: 17,
    });
    expect(font("en", "regular", "h2")).toMatchObject({
      fontFamily: "Baloo2-SemiBold",
      fontSize: 20,
    });
    expect(font("en", "regular", "label").fontFamily).toBe("Hind-SemiBold");
    expect(font("en", "regular", "display").fontFamily).toBe("Baloo2-Bold");
  });

  it("Hindi: Noto Sans Devanagari for body and headings, never below 14px, room for matras", () => {
    expect(font("hi", "regular", "body")).toMatchObject({
      fontFamily: "NotoSansDevanagari-Regular",
      fontSize: 17,
    });
    expect(font("hi", "regular", "h2").fontFamily).toBe("NotoSansDevanagari-SemiBold");
    expect(font("hi", "regular", "display").fontFamily).toBe("NotoSansDevanagari-Bold");
    for (const role of roles) {
      const f = font("hi", "regular", role);
      expect(f.fontSize, role).toBeGreaterThanOrEqual(TELUGU_MIN);
      expect(f.lineHeight, role).toBeGreaterThanOrEqual(Math.ceil(f.fontSize * 1.35));
    }
  });

  it("Telugu: Hind Guntur (headings in its bold weights), body 17px, never below 14px, room for vowel signs", () => {
    expect(font("te", "regular", "body")).toMatchObject({
      fontFamily: "HindGuntur-Regular",
      fontSize: 17,
    });
    for (const role of roles) {
      const f = font("te", "regular", role);
      expect(f.fontFamily, role).toMatch(/^HindGuntur-/);
      expect(f.fontSize, role).toBeGreaterThanOrEqual(TELUGU_MIN);
      // Line height leaves room above and below for vowel signs (no clipping).
      expect(f.lineHeight / f.fontSize, role).toBeGreaterThanOrEqual(1.35);
    }
  });

  it("every Telugu style, headings included, uses a font that draws Telugu correctly on Android", () => {
    // Baloo Tammudu 2 dropped the virama on Android ("లాగిన" for "లాగిన్"): only fonts checked on the
    // emulator are allowed (ANDROID_TELUGU_FONTS).
    const weights: Weight[] = ["regular", "medium", "semibold", "bold"];
    for (const role of roles) {
      for (const w of weights) {
        expect(ANDROID_TELUGU_FONTS, `${role} ${w}`).toContain(font("te", w, role).fontFamily);
      }
    }
    for (const f of Object.values(tokens.mobileFonts.teluguHeading))
      expect(ANDROID_TELUGU_FONTS).toContain(f);
  });

  it("follows the phone's font-size setting, up to 1.3x", () => {
    expect(TEXT_SCALING).toEqual({ allowFontScaling: true, maxFontSizeMultiplier: 1.3 });
    // Smallest setting (0.85): body text still at least 13px; largest (2.0): capped at 1.3x.
    expect(scaledSize("body", 0.85)).toBeGreaterThanOrEqual(13);
    expect(scaledSize("label", 1)).toBe(14);
    expect(scaledSize("body", 2)).toBeCloseTo(22.1);
    expect(scaledSize("display", 2)).toBeLessThanOrEqual(42.9);
  });

  it("at the largest setting, a heading still fits the smallest phone (360dp) and the largest (430dp)", () => {
    // Measured on "accommodation": 0.55em per letter in Baloo 2 SemiBold, 0.559em in Bold (display,
    // band); 20dp gutters each side.
    for (const width of [360, 430]) {
      const room = width - 2 * tokens.layout.gutterMobile;
      for (const role of ["display", "h1", "h2"] as const) {
        const em = (tokens.type[role] as { weight?: number }).weight === 700 ? 0.559 : 0.55;
        const perLine = Math.floor(room / (scaledSize(role, 2) * em));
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

/** A TrueType font's own line in em: hhea ascender + descender + line gap over head.unitsPerEm. */
function fontLine(file: string): number {
  const b = readFileSync(join(__dirname, "../assets/fonts", file));
  const tables = new Map<string, number>();
  for (let i = 0; i < b.readUInt16BE(4); i++) {
    const at = 12 + i * 16;
    tables.set(b.toString("latin1", at, at + 4), b.readUInt32BE(at + 8));
  }
  const hhea = tables.get("hhea")!;
  const upm = b.readUInt16BE(tables.get("head")! + 18);
  return (b.readInt16BE(hhea + 4) - b.readInt16BE(hhea + 6) + b.readInt16BE(hhea + 8)) / upm;
}

describe("Telugu and Hindi line heights fit the font on every platform (a shorter line cuts vowel signs off)", () => {
  const weights: Weight[] = ["regular", "medium", "semibold", "bold"];
  const scripts = [
    { locale: "te", line: FONT_LINE.telugu, prefix: "HindGuntur-" },
    { locale: "hi", line: FONT_LINE.hindi, prefix: "NotoSansDevanagari-" },
  ] as const;

  it("FONT_LINE is the line of every weight's font file", () => {
    for (const { line, prefix } of scripts)
      for (const f of readdirSync(join(__dirname, "../assets/fonts")).filter((n) =>
        n.startsWith(prefix),
      ))
        expect(Math.abs(fontLine(f) - line), f).toBeLessThan(0.002);
  });

  it("every role and weight, at every width, on iOS, Android and web, has a line at least the font's own line", () => {
    for (const { locale, line } of scripts)
      for (const role of roles)
        for (const w of weights)
          for (const os of ["ios", "android", "web", undefined]) {
            const st = font(locale, w, role, os);
            expect(st.lineHeight, `${locale} ${role} ${w} ${os}`).toBeGreaterThanOrEqual(
              st.fontSize * line,
            );
            for (const width of [320, 360, 390, 430, 768, 1024]) {
              const at = fontAtWidth(width, locale, w, role, os);
              expect(
                at.lineHeight,
                `${locale} ${role} ${w} ${os} @${width}`,
              ).toBeGreaterThanOrEqual(at.fontSize * line);
            }
          }
  });

  it("Telugu uses the font's own line (1.888) on Android too, headings included, centred; sizes match iOS", () => {
    for (const { locale } of scripts)
      for (const role of roles)
        for (const w of weights) {
          const ios = font(locale, w, role, "ios");
          const android = font(locale, w, role, "android");
          expect(android.fontSize).toBe(ios.fontSize);
          expect(android.lineHeight).toBe(ios.lineHeight);
          expect(android).toMatchObject({ textAlignVertical: "center" });
          expect(ios).not.toHaveProperty("textAlignVertical");
        }
    const te = font("te", "regular", "body", "android");
    expect(te.lineHeight).toBe(Math.ceil(te.fontSize * FONT_LINE.telugu));
    const h2 = font("te", "regular", "h2", "android");
    expect(h2.lineHeight).toBe(Math.ceil(h2.fontSize * FONT_LINE.telugu));
    const hi = font("hi", "regular", "h2", "android");
    expect(hi.lineHeight).toBeGreaterThanOrEqual(Math.ceil(hi.fontSize * FONT_LINE.hindi));
    expect(font("en", "regular", "body", "android")).toEqual(font("en", "regular", "body"));
    expect(font("en", "regular", "body", "ios")).toEqual(font("en", "regular", "body"));
  });
});
