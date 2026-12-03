import { Image } from "react-native";

// The NivasGo lockup, rendered from packages/ui-tokens/brand by build_brand.py (3x PNG, 393 x 90).
const RATIO = 393 / 90;
const files = {
  light: require("../assets/brand/lockup.png"),
  dark: require("../assets/brand/lockup-white.png"),
};

/** The lockup; `onDark` for ink backgrounds. */
export function Logo({ onDark = false, height = 26 }: { onDark?: boolean; height?: number }) {
  return (
    <Image
      source={onDark ? files.dark : files.light}
      accessibilityRole="image"
      accessibilityLabel="NivasGo"
      style={{ height, width: Math.round(height * RATIO) }}
    />
  );
}
