"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { Icon, type IconName } from "@/components/icons";

export const OWNER_NAV_COOKIE = "nivasgo-owner-nav";

export type SidebarGroup = {
  id: string;
  label: string;
  items: {
    id: string;
    href: string;
    label: string;
    icon: IconName;
    badge?: number;
    current: boolean;
  }[];
};

/**
 * The owner console sidebar from 768px (Srini, 2026-12-07): grouped items with icons. Tablets (768–1279) show
 * icons only until "Show menu names" opens it (remembered in a cookie); from 1280 it is always open. Names are
 * never cut: a long Telugu name wraps to a second line. Rows are 40px (Srini, 2026-12-07); the sidebar scrolls on
 * its own when the groups don't fit the window. Requests carries a badge with the requests waiting.
 */
export function OwnerSidebar({
  label,
  groups,
  initialOpen,
  showLabels,
  hideLabels,
  bottom,
}: {
  label: string;
  groups: SidebarGroup[];
  initialOpen: boolean;
  showLabels: string;
  hideLabels: string;
  bottom: ReactNode;
}) {
  const [open, setOpen] = useState(initialOpen);
  const toggle = () => {
    const next = !open;
    setOpen(next);
    document.cookie = `${OWNER_NAV_COOKIE}=${next ? "open" : "icons"}; path=/; max-age=31536000; samesite=lax`;
  };
  // Closed on a tablet: names are for screen readers only (and the tooltip); from xl they always show.
  const name = open ? "min-w-0 flex-1 break-words" : "sr-only xl:not-sr-only xl:min-w-0 xl:flex-1";
  return (
    <nav
      aria-label={label}
      data-open={open}
      className={`sticky top-0 hidden h-dvh shrink-0 flex-col gap-2 overflow-y-auto bg-surface-subtle py-3 text-ink md:flex ${
        open ? "w-64 px-3" : "w-18 px-2 xl:w-64 xl:px-3"
      }`}
    >
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        title={open ? hideLabels : showLabels}
        className={`flex min-h-11 items-center gap-3 rounded-control px-3 text-small text-ink-muted hover:bg-surface hover:text-ink xl:hidden ${
          open ? "" : "justify-center px-0"
        }`}
      >
        <Icon name="sidebar" />
        <span className={open ? "" : "sr-only"}>{open ? hideLabels : showLabels}</span>
      </button>
      {groups.map((g) => (
        <div key={g.id} className="flex flex-col gap-1 xl:gap-0">
          <p
            id={`nav-group-${g.id}`}
            className={`px-3 pt-2 text-label font-semibold text-ink-muted ${
              open ? "" : "sr-only xl:not-sr-only"
            }`}
          >
            {g.label}
          </p>
          {!open && <hr aria-hidden className="mx-2 border-line xl:hidden" />}
          <ul aria-labelledby={`nav-group-${g.id}`} className="flex flex-col gap-1 xl:gap-0">
            {g.items.map((n) => (
              <li key={n.id}>
                <Link
                  href={n.href}
                  title={n.label}
                  aria-current={n.current ? "page" : undefined}
                  className={`group relative flex min-h-10 items-center gap-3 rounded-control py-1 text-small no-underline ${
                    open ? "px-3" : "justify-center px-0 xl:justify-start xl:px-3"
                  } ${
                    n.current
                      ? "bg-surface font-semibold text-ink"
                      : "text-ink-muted hover:bg-surface hover:text-ink"
                  }`}
                >
                  {/* Brand tint on the current item's icon (Srini, item 5); the others stay quiet. */}
                  <Icon
                    name={n.icon}
                    className={`shrink-0 ${n.current ? "text-accent-text" : "group-hover:text-ink"}`}
                  />
                  <span className={name}>{n.label}</span>
                  {n.badge ? (
                    <span
                      data-testid={`nav-badge-${n.id}`}
                      className={`min-w-6 rounded-chip bg-accent-text px-2 text-center text-label text-surface ${
                        open ? "" : "absolute -top-1 right-0 xl:static"
                      }`}
                    >
                      {n.badge}
                    </span>
                  ) : null}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ))}
      <div className={`mt-auto flex flex-col gap-2 pt-2 ${open ? "" : "hidden xl:flex"}`}>
        {bottom}
      </div>
    </nav>
  );
}
