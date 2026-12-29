import type { Locale } from "@nivasgo/i18n";
import { tokens, type TextRole } from "@nivasgo/ui-tokens";
import { Platform, useWindowDimensions } from "react-native";
import { metricsAt, type Metrics } from "./layout-core";
import { font as fontCore, fontAtWidth as fontAtWidthCore, type Weight } from "./type-core";

export { tokens };
export type { TextRole };
export const color = tokens.color;

export { scaledSize, widthFactor, TELUGU_MIN, TEXT_SCALING, type Weight } from "./type-core";

/** `font()` for this platform: on iOS, Telugu and Hindi lines fit their fonts (type-core FONT_LINE). */
export const font = (locale: Locale, weight: Weight = "regular", role: TextRole = "body") =>
  fontCore(locale, weight, role, Platform.OS);

/** `fontAtWidth()` for this platform. */
export const fontAtWidth = (
  width: number,
  locale: Locale,
  weight: Weight = "regular",
  role: TextRole = "body",
) => fontAtWidthCore(width, locale, weight, role, Platform.OS);

/**
 * Type that follows the screen: `const type = useType(); style={type(locale, "semibold", "h2")}`. Same
 * arguments as `font()`, but sizes scale with the window width between the token minimum (0.9x) and the
 * role's maximum (tokens.type.<role>.maxSize); 1x at 360dp. Use it (or <Txt>, which does) instead of
 * `font()` in screens. The phone's font setting still applies on top, capped at tokens.maxFontScale.
 */
export function useType() {
  const { width } = useWindowDimensions();
  return (locale: Locale, weight: Weight = "regular", role: TextRole = "body") =>
    fontAtWidthCore(width, locale, weight, role, Platform.OS);
}

/** Spacing and control heights that follow the window width: `const m = useMetrics(); style={{ padding: m.md, minHeight: m.field }}`. */
export function useMetrics(): Metrics {
  const { width } = useWindowDimensions();
  return metricsAt(width);
}

/** The font files app/_layout.tsx loads with expo-font, keyed by the names font() returns. */
export const FONT_FILES = {
  "Hind-Regular": require("../assets/fonts/Hind-Regular.ttf"),
  "Hind-Medium": require("../assets/fonts/Hind-Medium.ttf"),
  "Hind-SemiBold": require("../assets/fonts/Hind-SemiBold.ttf"),
  "Hind-Bold": require("../assets/fonts/Hind-Bold.ttf"),
  "HindGuntur-Regular": require("../assets/fonts/HindGuntur-Regular.ttf"),
  "HindGuntur-Medium": require("../assets/fonts/HindGuntur-Medium.ttf"),
  "HindGuntur-SemiBold": require("../assets/fonts/HindGuntur-SemiBold.ttf"),
  "HindGuntur-Bold": require("../assets/fonts/HindGuntur-Bold.ttf"),
  "NotoSansDevanagari-Regular": require("../assets/fonts/NotoSansDevanagari-Regular.ttf"),
  "NotoSansDevanagari-Medium": require("../assets/fonts/NotoSansDevanagari-Medium.ttf"),
  "NotoSansDevanagari-SemiBold": require("../assets/fonts/NotoSansDevanagari-SemiBold.ttf"),
  "NotoSansDevanagari-Bold": require("../assets/fonts/NotoSansDevanagari-Bold.ttf"),
  "Baloo2-SemiBold": require("../assets/fonts/Baloo2-SemiBold.ttf"),
  "Baloo2-Bold": require("../assets/fonts/Baloo2-Bold.ttf"),
} as const;
