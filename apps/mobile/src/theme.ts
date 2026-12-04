import { tokens, type TextRole } from "@nivasgo/ui-tokens";

export { tokens };
export type { TextRole };
export const color = tokens.color;

export { font, scaledSize, TELUGU_MIN, TEXT_SCALING, type Weight } from "./type-core";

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
