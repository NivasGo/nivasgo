import { Image } from "react-native";
import { useMetrics } from "@/theme";

// The NivasGo lockup, rendered from packages/ui-tokens/brand by build_brand.py (3x PNG, 393 x 90).
const RATIO = 393 / 90;
const files = {
  light: require("../assets/brand/lockup.png"),
  dark: require("../assets/brand/lockup-white.png"),
};

/** The lockup; `onDark` for ink backgrounds. `height` in dp; without one it is 26dp at 360dp and follows the width. */
export function Logo({ onDark = false, height: given }: { onDark?: boolean; height?: number }) {
  const m = useMetrics();
  const height = given ?? m.tx(26);
  return (
    <Image
      source={onDark ? files.dark : files.light}
      accessibilityRole="image"
      accessibilityLabel="NivasGo"
      style={{ height, width: Math.round(height * RATIO) }}
    />
  );
}
