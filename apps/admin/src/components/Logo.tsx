import lockup from "@nivasgo/ui-tokens/brand/lockup.svg";
import lockupWhite from "@nivasgo/ui-tokens/brand/lockup-white.svg";
import Image from "next/image";

/**
 * The NivasGo lockup (interim mark + name). The files live in packages/ui-tokens/brand: replacing them
 * there swaps the logo everywhere. `onDark` for ink backgrounds (white mark and name, coral step).
 */
export function Logo({ onDark = false, height = 30 }: { onDark?: boolean; height?: number }) {
  const src = onDark ? lockupWhite : lockup;
  return (
    <Image
      src={src}
      alt="NivasGo"
      height={height}
      width={Math.round((src.width / src.height) * height)}
      priority
      unoptimized
    />
  );
}
