import { tokens, type TextRole } from "@nivasgo/ui-tokens";

export { tokens };
export type { TextRole };
export const color = tokens.color;

export { font, scaledSize, TELUGU_MIN, TEXT_SCALING, type Weight } from "./type-core";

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
  "Baloo2-SemiBold": require("../assets/fonts/Baloo2-SemiBold.ttf"),
  "Baloo2-Bold": require("../assets/fonts/Baloo2-Bold.ttf"),
  "BalooTammudu2-SemiBold": require("../assets/fonts/BalooTammudu2-SemiBold.ttf"),
  "BalooTammudu2-Bold": require("../assets/fonts/BalooTammudu2-Bold.ttf"),
} as const;
