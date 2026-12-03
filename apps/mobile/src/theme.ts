import type { Locale } from "@nivasgo/i18n";
import { tokens, type TextRole } from "@nivasgo/ui-tokens";

export { tokens };
export type { TextRole };
export const color = tokens.color;

export type Weight = "regular" | "medium" | "semibold" | "bold";

// React Native needs one font file per weight (assets/fonts, loaded in app/_layout.tsx). Body text is
// Instrument Sans, headings Anek Latin 600 at the width of their level, Telugu Anek Telugu.
const HEADING_FILES = tokens.mobileFonts.heading;

/**
 * Text style for a type role (tokens.type: display, h1-h3, lead, body, small, label) in the given
 * language. Phone sizes from the type scale; Telugu gets the 1.6 line height so vowel signs never clip.
 */
export function font(locale: Locale, weight: Weight = "regular", role: TextRole = "body") {
  const t = tokens.type[role];
  const size = Math.max(tokens.minFontSize, t.size);
  if (locale === "te") {
    const w = t.heading ? "semibold" : "weight" in t ? "semibold" : weight;
    return {
      fontFamily: tokens.mobileFonts.telugu[w],
      fontSize: size,
      lineHeight: Math.round(size * (t.heading ? 1.35 : tokens.lineHeight.telugu)),
    };
  }
  if (t.heading && "stretch" in t) {
    return {
      fontFamily: HEADING_FILES[String(t.stretch) as keyof typeof HEADING_FILES],
      fontSize: size,
      lineHeight: t.lineHeight,
      letterSpacing: size * tokens.headingTracking,
    };
  }
  const w = "weight" in t ? "semibold" : weight;
  return { fontFamily: tokens.mobileFonts.body[w], fontSize: size, lineHeight: t.lineHeight };
}

/** The font files app/_layout.tsx loads with expo-font, keyed by the names font() returns. */
export const FONT_FILES = {
  "InstrumentSans-Regular": require("../assets/fonts/InstrumentSans-Regular.ttf"),
  "InstrumentSans-Medium": require("../assets/fonts/InstrumentSans-Medium.ttf"),
  "InstrumentSans-SemiBold": require("../assets/fonts/InstrumentSans-SemiBold.ttf"),
  "InstrumentSans-Bold": require("../assets/fonts/InstrumentSans-Bold.ttf"),
  "AnekLatin-SemiBold106": require("../assets/fonts/AnekLatin-SemiBold106.ttf"),
  "AnekLatin-SemiBold108": require("../assets/fonts/AnekLatin-SemiBold108.ttf"),
  "AnekLatin-SemiBold112": require("../assets/fonts/AnekLatin-SemiBold112.ttf"),
  "AnekTelugu-Regular": require("../assets/fonts/AnekTelugu-Regular.ttf"),
  "AnekTelugu-Medium": require("../assets/fonts/AnekTelugu-Medium.ttf"),
  "AnekTelugu-SemiBold": require("../assets/fonts/AnekTelugu-SemiBold.ttf"),
} as const;
