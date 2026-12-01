import type { Locale } from "@nivasgo/i18n";
import { tokens } from "@nivasgo/ui-tokens";

export { tokens };
export const color = tokens.color;

type Weight = "regular" | "medium" | "semibold" | "bold";

// React Native needs one font family per weight. Telugu text uses Noto Sans Telugu (design spec).
const families: Record<Locale, Record<Weight, string>> = {
  en: {
    regular: "Inter_400Regular",
    medium: "Inter_500Medium",
    semibold: "Inter_600SemiBold",
    bold: "Inter_700Bold",
  },
  te: {
    regular: "NotoSansTelugu_400Regular",
    medium: "NotoSansTelugu_400Regular",
    semibold: "NotoSansTelugu_600SemiBold",
    bold: "NotoSansTelugu_600SemiBold",
  },
};

/** Text style for the given language: font family per weight, and the 1.6 line height for Telugu. */
export function font(
  locale: Locale,
  weight: Weight = "regular",
  size: number = tokens.fontSize.body.size,
) {
  const lineHeight = locale === "te" ? tokens.lineHeight.telugu : 1.4;
  return {
    fontFamily: families[locale][weight],
    fontSize: size,
    lineHeight: Math.round(size * lineHeight),
  };
}
