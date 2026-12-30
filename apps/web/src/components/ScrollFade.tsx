"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

/**
 * A row that scrolls sideways when it doesn't fit (chips): nothing wraps away or is cut off, and the edge that has
 * more content past it fades out as a hint to swipe. The fade is a CSS mask, sized in rem, and only present while
 * there is something past that edge.
 */
export function ScrollFade({
  children,
  className = "",
  phoneOnly = false,
  ...aria
}: {
  children: ReactNode;
  className?: string;
  /** Scroll sideways only below the sm (true) or md ("md") breakpoint: wider windows lay the row out normally, and
   * popups stay unclipped. */
  phoneOnly?: boolean | "md";
  role?: string;
  "aria-label"?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [edge, setEdge] = useState({ start: false, end: false });
  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const start = el.scrollLeft > 2;
    const end = el.scrollWidth - el.clientWidth - el.scrollLeft > 2;
    setEdge((old) => (old.start === start && old.end === end ? old : { start, end }));
  }, []);
  useEffect(() => {
    measure();
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [measure]);
  const fade = `linear-gradient(to right, transparent 0, black ${edge.start ? "2rem" : "0"}, black calc(100% - ${edge.end ? "2rem" : "0px"}), transparent 100%)`;
  // The mask clips and stacks everything inside it, so with phoneOnly it applies only below sm: wider windows keep
  // Distance from's popup unclipped and clickable.
  const [scroll, mask] =
    phoneOnly === "md"
      ? [
          "max-md:overflow-x-auto",
          "max-md:[mask-image:var(--fade)] max-md:[-webkit-mask-image:var(--fade)]",
        ]
      : phoneOnly
        ? [
            "max-sm:overflow-x-auto",
            "max-sm:[mask-image:var(--fade)] max-sm:[-webkit-mask-image:var(--fade)]",
          ]
        : ["overflow-x-auto", "[mask-image:var(--fade)] [-webkit-mask-image:var(--fade)]"];
  return (
    <div
      ref={ref}
      onScroll={measure}
      {...aria}
      className={`${scroll} [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${mask} ${className}`}
      style={{ ["--fade" as string]: fade }}
    >
      {children}
    </div>
  );
}
