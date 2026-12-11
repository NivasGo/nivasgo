import { t, type Locale } from "@nivasgo/i18n";
import Link from "next/link";
import type { ReactNode } from "react";

export type BottomTab = "home" | "search" | "bookings" | "shortlist" | "account";

/** Phone bottom navigation (docs/design layout rules: one column + bottom nav below 768px). */
export function BottomNav({
  locale,
  active,
  city,
}: {
  locale: Locale;
  active?: BottomTab;
  city: string;
}) {
  const tabs: { id: BottomTab; href: string; label: string; icon: ReactNode }[] = [
    {
      id: "home",
      href: "/",
      label: t(locale, "nav.home"),
      icon: <path d="M4 11 12 4l8 7v9H4z" />,
    },
    {
      id: "search",
      href: `/search?city=${city}`,
      label: t(locale, "nav.search"),
      icon: (
        <>
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5" />
        </>
      ),
    },
    {
      id: "bookings",
      href: "/bookings",
      label: t(locale, "nav.bookings"),
      icon: (
        <>
          <rect x="4" y="5" width="16" height="15" rx="2" />
          <path d="M8 3v4M16 3v4M4 10h16" />
        </>
      ),
    },
    {
      id: "shortlist",
      href: "/shortlist",
      label: t(locale, "nav.shortlist"),
      icon: <path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z" />,
    },
    {
      id: "account",
      href: "/account",
      label: t(locale, "nav.account"),
      icon: (
        <>
          <circle cx="12" cy="8" r="4" />
          <path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6" />
        </>
      ),
    },
  ];
  return (
    <nav
      aria-label={t(locale, "nav.main")}
      className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-5 border-t border-line bg-surface md:hidden print:hidden"
    >
      {tabs.map((tab) => (
        <Link
          key={tab.id}
          href={tab.href}
          aria-current={active === tab.id ? "page" : undefined}
          className={`flex min-h-14 flex-col items-center justify-center gap-0.5 text-label no-underline ${
            active === tab.id ? "font-semibold text-ink" : "text-ink-muted"
          }`}
        >
          <svg
            width="22"
            height="22"
            viewBox="0 0 24 24"
            aria-hidden="true"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          >
            {tab.icon}
          </svg>
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}
