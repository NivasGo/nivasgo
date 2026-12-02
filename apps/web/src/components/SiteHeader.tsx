import { listCities } from "@nivasgo/api-client";
import { t, type Locale } from "@nivasgo/i18n";
import Link from "next/link";
import type { ReactNode } from "react";
import { CityPicker } from "@/components/CityPicker";
import { LanguageSwitch } from "@/components/LanguageSwitch";
import { Logo } from "@/components/Logo";
import { UserMenu } from "@/components/UserMenu";
import { publicClient } from "@/lib/api";
import { searchHref } from "@/lib/search";

/** Tenant site header (docs/design/screens/web/Home.dc.html). Nav links show from 1024px. */
export async function SiteHeader({
  locale,
  city,
  children,
}: {
  locale: Locale;
  city: string;
  children?: ReactNode;
}) {
  const { data: cities } = await listCities({ client: publicClient(3600) });
  const options = (cities ?? []).map((c) => ({
    slug: c.slug,
    name: locale === "te" ? c.name_te : c.name,
  }));
  const nav = [
    { href: searchHref({ city, gender: "girls" }), label: t(locale, "nav.girlsPg") },
    { href: searchHref({ city, gender: "boys" }), label: t(locale, "nav.boysPg") },
    { href: searchHref({ city, kind: "coliving" }), label: t(locale, "nav.coliving") },
    { href: searchHref({ city, kind: "hostel" }), label: t(locale, "nav.hostels") },
  ];
  return (
    <header className="sticky top-0 z-20 border-b border-line bg-ground">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-30 focus:rounded-control focus:bg-ground focus:p-2"
      >
        {t(locale, "nav.skipToContent")}
      </a>
      <div className="mx-auto flex h-16 max-w-[1240px] items-center gap-3 px-4 sm:gap-5 sm:px-6">
        <Link href="/" className="flex min-h-11 items-center no-underline" aria-label="NivasGo">
          <Logo />
        </Link>
        {options.length > 0 && (
          <span className="hidden sm:block">
            <CityPicker cities={options} current={city} label={t(locale, "city.change")} />
          </span>
        )}
        {children}
        <nav
          aria-label={t(locale, "nav.main")}
          className="ml-2 hidden gap-5 whitespace-nowrap xl:flex"
        >
          {nav.map((n) => (
            <Link
              key={n.label}
              href={n.href}
              className="text-ink-900 no-underline hover:text-teal-700"
            >
              {n.label}
            </Link>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-2 sm:gap-3">
          <span className="hidden sm:block">
            <LanguageSwitch current={locale} label={t(locale, "language.switch")} />
          </span>
          <Link
            href="/list-your-pg"
            className="hidden h-9 items-center whitespace-nowrap rounded-control border border-teal-700 px-3.5 font-semibold text-teal-700 no-underline md:flex"
          >
            {t(locale, "listYourPg")}
          </Link>
          <UserMenu locale={locale} />
        </div>
      </div>
    </header>
  );
}
