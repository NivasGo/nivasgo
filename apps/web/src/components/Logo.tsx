import lockup from "@nivasgo/ui-tokens/brand/lockup.svg";
import lockupWhite from "@nivasgo/ui-tokens/brand/lockup-white.svg";
import mark from "@nivasgo/ui-tokens/brand/mark.svg";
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

/**
 * The lockup, or only the mark on very narrow phones (under 420px), so the header keeps room for the city and the
 * account button without anything overlapping.
 */
export function HeaderLogo() {
  return (
    <>
      <span className="max-[26.25rem]:hidden">
        <Logo />
      </span>
      <span className="min-[26.25rem]:hidden">
        <Image
          src={mark}
          alt="NivasGo"
          height={30}
          width={Math.round((mark.width / mark.height) * 30)}
          priority
          unoptimized
        />
      </span>
    </>
  );
}
