import type { Locale } from "@nivasgo/i18n";
import { tokens, type TextRole } from "@nivasgo/ui-tokens";

export type Weight = "regular" | "medium" | "semibold" | "bold";

// React Native needs one font file per weight (assets/fonts, loaded in app/_layout.tsx). Body text is
// Hind, headings Baloo 2 (600, display 700); Hindi: Noto Sans Devanagari for everything; Telugu: Hind Guntur for everything, headings in its bold
// weights (Android drops the virama in Baloo Tammudu 2, docs/design/README.md "Type").
const F = tokens.mobileFonts;
const headingWeight = (t: (typeof tokens.type)[TextRole]) =>
  ("weight" in t ? t.weight : tokens.headingWeight) >= 700 ? "bold" : "semibold";
export const TELUGU_MIN = 14;

/**
 * Each script font's own line, in em: hhea ascender + descender (+ line gap) of the files in assets/fonts
 * (test/type.test.ts reads them). iOS cuts off whatever a smaller line height leaves out, at the top: Telugu
 * vowel signs above the letter disappeared at 1.35 and 1.6. Android draws them anyway, so only iOS uses these.
 */
export const FONT_LINE = { telugu: 1.888, hindi: 1.304 } as const;

/** The line height for a script on a platform: the design ratio, but on iOS never less than the font's own line. */
const lineRatio = (ratio: number, fontLine: number, os?: string) =>
  os === "ios" ? Math.max(ratio, fontLine) : ratio;

/**
 * On every Text and TextInput: follow the phone's font-size setting (accessibility), up to 1.3x the type
 * scale so layouts still hold at the largest setting. test/type.test.ts checks no Text is missing it.
 */
export const TEXT_SCALING = {
  allowFontScaling: true,
  maxFontSizeMultiplier: tokens.maxFontScale,
} as const;

/** The size a role is drawn at for a device font scale (1 = default), as React Native applies it. */
export const scaledSize = (role: TextRole, fontScale: number, locale: Locale = "en") =>
  font(locale, "regular", role).fontSize * Math.min(Math.max(fontScale, 0), tokens.maxFontScale);

/**
 * Text style for a type role (tokens.type: display, h1-h3, lead, body, small, label) in the given
 * language. Phone sizes from the type scale; Telugu gets the 1.6 line height so vowel signs never clip.
 * `os` is Platform.OS (theme.ts passes it): on iOS, Telugu and Hindi lines are at least the font's own line.
 */
export function font(
  locale: Locale,
  weight: Weight = "regular",
  role: TextRole = "body",
  os?: string,
) {
  const t = tokens.type[role];
  const size = Math.max(tokens.minFontSize, t.size);
  if (locale === "te") {
    // Telugu vowel signs need room: never below 14px, body at 16px, line height 1.6 (headings 1.35).
    const teSize = Math.max(TELUGU_MIN, size);
    const w = "weight" in t ? "semibold" : weight;
    return {
      fontFamily: t.heading ? F.teluguHeading[headingWeight(t)] : F.telugu[w],
      fontSize: teSize,
      lineHeight: Math.ceil(
        teSize * lineRatio(t.heading ? 1.35 : tokens.lineHeight.telugu, FONT_LINE.telugu, os),
      ),
    };
  }
  if (locale === "hi") {
    // Devanagari matras need room too: Noto Sans Devanagari for body and headings, line height 1.6.
    const hiSize = Math.max(TELUGU_MIN, size);
    const w = "weight" in t ? "semibold" : weight;
    return {
      fontFamily: t.heading ? F.hindi[headingWeight(t)] : F.hindi[w],
      fontSize: hiSize,
      lineHeight: Math.ceil(
        hiSize * lineRatio(t.heading ? 1.35 : tokens.lineHeight.hindi, FONT_LINE.hindi, os),
      ),
    };
  }
  if (t.heading) {
    return {
      fontFamily: F.heading[headingWeight(t)],
      fontSize: size,
      lineHeight: t.lineHeight,
      letterSpacing: size * tokens.headingTracking,
    };
  }
  const w = "weight" in t ? "semibold" : weight;
  return { fontFamily: F.body[w], fontSize: size, lineHeight: t.lineHeight };
}

/**
 * A value that is `min` up to the reference width (360dp) and `max` from tokens.appScale.maxWidth (1440dp) up, linear in
 * between: the same line as the web's clamp() (packages/ui-tokens/scripts/generate.mjs), so a phone, a tablet and a
 * laptop all scale type, spacing and control heights from one rule. Pure, so it is unit-tested.
 */
export function scaleAt(min: number, max: number, width: number): number {
  const { refWidth, maxWidth } = tokens.appScale;
  if (!(width > 0) || max <= min) return min;
  const k = Math.min(1, Math.max(0, (width - refWidth) / (maxWidth - refWidth)));
  return min + (max - min) * k;
}

/**
 * How much a role's phone size is scaled for a screen width in dp: 1 at tokens.appScale.refWidth (360), down to
 * minFactor (0.9) on narrower screens, up to the role's maxSize / size on wider ones, linearly up to 1440dp. Every
 * role is fluid between its min and max (tokens.json type), headings and body alike.
 */
export function widthFactor(role: TextRole, width: number): number {
  const { refWidth, minFactor } = tokens.appScale;
  const t = tokens.type[role];
  if (!(width > 0)) return 1;
  if (width < refWidth) return Math.max(minFactor, width / refWidth);
  return scaleAt(t.size, t.maxSize, width) / t.size;
}

/**
 * `font()` scaled for the screen width. Never below the minimum (13px, Telugu and Hindi 14px); line height
 * and letter spacing follow the size. The phone's font-size setting is applied on top by React Native
 * (TEXT_SCALING, capped at tokens.maxFontScale).
 */
export function fontAtWidth(
  width: number,
  locale: Locale,
  weight: Weight = "regular",
  role: TextRole = "body",
  os?: string,
) {
  const base = font(locale, weight, role, os);
  const factor = widthFactor(role, width);
  if (factor === 1) return base;
  const floor = locale === "en" ? tokens.minFontSize : TELUGU_MIN;
  const fontSize = Math.max(floor, Math.round(base.fontSize * factor));
  const k = fontSize / base.fontSize;
  return {
    ...base,
    fontSize,
    lineHeight: Math.ceil(base.lineHeight * k),
    ...(base.letterSpacing ? { letterSpacing: base.letterSpacing * k } : {}),
  };
}

/**
 * Fonts checked on Android to draw Telugu correctly: virama (్) kept, conjuncts and vowel signs joined.
 * Every Telugu text style must use one of these (test/type.test.ts). Add a font here only after an
 * emulator screenshot of "లాగిన్ అవ్వండి", "పాస్‌వర్డ్" and "మీ షార్ట్‌లిస్ట్" in it.
 */
export const ANDROID_TELUGU_FONTS: readonly string[] = [
  "HindGuntur-Regular",
  "HindGuntur-Medium",
  "HindGuntur-SemiBold",
  "HindGuntur-Bold",
];
