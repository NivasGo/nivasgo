"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

/**
 * The admin menu as a horizontal tab row on phones and tablets (a column from lg), like the owner console
 * (apps/web OwnerTabs). The active item is scrolled into view, and a fade on either edge shows there is more.
 */
export function NavTabs({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLUListElement>(null);
  const [more, setMore] = useState({ left: false, right: false });

  useEffect(() => {
    const ul = ref.current;
    if (!ul) return;
    const update = () =>
      setMore({
        left: ul.scrollLeft > 4,
        right: ul.scrollLeft + ul.clientWidth < ul.scrollWidth - 4,
      });
    const active = ul.querySelector<HTMLElement>('[aria-current="page"]');
    if (active && ul.scrollWidth > ul.clientWidth) {
      // Centre the active item without scrolling the page vertically.
      ul.scrollLeft = active.offsetLeft - (ul.clientWidth - active.offsetWidth) / 2;
    }
    update();
    ul.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      ul.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, []);

  const fade = "pointer-events-none absolute inset-y-0 w-10 from-surface to-transparent lg:hidden";
  return (
    <div className="relative">
      <ul
        ref={ref}
        className="relative flex gap-1 overflow-x-auto [scrollbar-width:none] lg:flex-col lg:overflow-visible"
      >
        {children}
      </ul>
      {more.left && <span aria-hidden className={`${fade} left-0 bg-linear-to-r`} />}
      {more.right && <span aria-hidden className={`${fade} right-0 bg-linear-to-l`} />}
    </div>
  );
}
