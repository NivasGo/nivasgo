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
 * (test/type.test.ts reads them). A smaller line height cuts off what it leaves out: on iOS the Telugu vowel
 * signs above the letter disappeared at 1.35 and 1.6, and Android clips them too (బాకీ drew as బాకి, ఫోటోలు as
 * ఫోటొలు). Every platform uses at least these, for every role.
 */
export const FONT_LINE = { telugu: 1.888, hindi: 1.304 } as const;

/** The line height for a script: the design ratio, but never less than the font's own line. */
const lineRatio = (ratio: number, fontLine: number) => Math.max(ratio, fontLine);

/** Android puts a taller line's extra room under the text unless told to centre it. */
const centred = (os?: string) => (os === "android" ? { textAlignVertical: "center" as const } : {});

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
 * language. Phone sizes from the type scale. Telugu and Hindi lines are at least the font's own line (FONT_LINE)
 * on every platform, so vowel signs and matras never clip; `os` is Platform.OS (theme.ts passes it): Android centres them.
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
    // Telugu vowel signs need room: never below 14px, body at 16px, line height the font's own 1.888.
    const teSize = Math.max(TELUGU_MIN, size);
    const w = "weight" in t ? "semibold" : weight;
    return {
      fontFamily: t.heading ? F.teluguHeading[headingWeight(t)] : F.telugu[w],
      fontSize: teSize,
      lineHeight: Math.ceil(
        teSize * lineRatio(t.heading ? 1.35 : tokens.lineHeight.telugu, FONT_LINE.telugu),
      ),
      ...centred(os),
    };
  }
  if (locale === "hi") {
    // Devanagari matras need room too: Noto Sans Devanagari, line height 1.6 (headings 1.35), never below the font's 1.304.
    const hiSize = Math.max(TELUGU_MIN, size);
    const w = "weight" in t ? "semibold" : weight;
    return {
      fontFamily: t.heading ? F.hindi[headingWeight(t)] : F.hindi[w],
      fontSize: hiSize,
      lineHeight: Math.ceil(
        hiSize * lineRatio(t.heading ? 1.35 : tokens.lineHeight.hindi, FONT_LINE.hindi),
      ),
      ...centred(os),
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
 * between: the web's clamp() line (packages/ui-tokens/scripts/generate.mjs). The app no longer sizes by it (APP_CURVE
 * below); kept for anything that must match the web exactly. Pure, so it is unit-tested.
 */
export function scaleAt(min: number, max: number, width: number): number {
  const { refWidth, maxWidth } = tokens.appScale;
  if (!(width > 0) || max <= min) return min;
  const k = Math.min(1, Math.max(0, (width - refWidth) / (maxWidth - refWidth)));
  return min + (max - min) * k;
}

/**
 * The app's own width scale (apps/mobile only; the web and admin keep tokens.json's clamp() values). Phones differ
 * far less in width than a phone and a laptop, so the web line (360 to 1440dp) left a 440dp phone at the 375dp
 * sizes. Here: today's sizes at 360dp, a clear step by 440dp (a large phone), on up to a tablet at 1024dp, flat
 * beyond. Each curve is a factor at those widths, linear between them, and never falls as the width grows.
 * Text steps about 9%; spacing more; page padding most, so a big phone reads as roomier, not just bigger.
 */
export const APP_STEPS = [360, 440, 1024] as const;
export const APP_CURVE = {
  text: [1, 1.09, 1.3],
  space: [1, 1.25, 1.6],
  pad: [1, 1.33, 1.9],
} as const;
export type Curve = keyof typeof APP_CURVE;

/** The factor a curve gives at a window width: 1 up to 360dp (and for an unknown width), flat from 1024dp. */
export function curveAt(curve: Curve, width: number): number {
  const f = APP_CURVE[curve];
  const [a, b, c] = APP_STEPS;
  if (!(width > a)) return 1;
  if (width <= b) return f[0] + ((f[1] - f[0]) * (width - a)) / (b - a);
  if (width <= c) return f[1] + ((f[2] - f[1]) * (width - b)) / (c - b);
  return f[2];
}

/** Text sizes go in half-dp steps: fine enough for a visible step between phones, no blurry in-between values. */
const half = (n: number) => Math.round(n * 2) / 2;

/**
 * How much type is scaled for a screen width in dp: 1 at 360dp, down to tokens.appScale.minFactor (0.9) on narrower
 * screens, up along APP_CURVE.text on wider ones (1.09 at 440dp, 1.3 from 1024dp). The same for every role, so the
 * hierarchy between headings and body holds at every width. `role` is kept for callers; it no longer changes it.
 */
export function widthFactor(_role: TextRole, width: number): number {
  const { refWidth, minFactor } = tokens.appScale;
  if (!(width > 0)) return 1;
  if (width < refWidth) return Math.max(minFactor, width / refWidth);
  return curveAt("text", width);
}

/**
 * `font()` scaled for the screen width. Never below the minimum (13px, Telugu and Hindi 14px); line height
 * and letter spacing follow the size, so Telugu and Hindi keep their iOS headroom (FONT_LINE) at every width.
 * The phone's font-size setting is applied on top by React Native (TEXT_SCALING, capped at tokens.maxFontScale).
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
  const fontSize = Math.max(floor, half(base.fontSize * factor));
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
