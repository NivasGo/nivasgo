import { listCities } from "@nivasgo/api-client";
import { PasswordPrompt } from "@/components/auth/PasswordPrompt";
import { VerifyEmailBanner } from "@/components/auth/VerifyEmailBanner";
import { t, type Locale } from "@nivasgo/i18n";
import { WEB_SESSION, currentUser } from "@nivasgo/web-session";
import Link from "next/link";
import type { ReactNode } from "react";
import { logoutAction } from "@/app/login/actions";
import { CityPicker } from "@/components/CityPicker";
import { HeaderFrame, MobileMenu } from "@/components/HeaderFrame";
import { LanguageMenu } from "@/components/LanguageMenu";
import { Icon } from "@/components/icons";
import { HeaderLogo } from "@/components/Logo";
import { ShortlistSync } from "@/components/ShortlistSync";
import { publicClient } from "@/lib/api";
import { ALL_PLACES_PATH } from "@/lib/kinds";

/**
 * Site header (every public page), 3.5–4.5rem tall (token: h-header), white; a line underneath once the page scrolls.
 * Wide screens (80rem+, the nav: variant; the full row needs that width): lockup + city pill · Find a place · For property owners · Help · language · Log in · Sign up.
 * Narrower (phones, tablets, small laptops): lockup + menu button; the sheet holds the same items.
 */
export async function SiteHeader({
  locale,
  city,
  children,
  passwordPrompt = true,
}: {
  locale: Locale;
  city: string;
  children?: ReactNode;
  passwordPrompt?: boolean;
}) {
  const [{ data: cities }, user] = await Promise.all([
    listCities({ client: publicClient(3600) }),
    currentUser(WEB_SESSION),
  ]);
  // Every active city is listed; one with no places yet reads "Coming soon" and can't be chosen.
  const options = (cities ?? []).map((c) => ({
    slug: c.slug,
    name: locale === "te" ? c.name_te : c.name,
    live: c.listings > 0 || c.slug === city,
  }));
  const nav = [
    { href: `/${ALL_PLACES_PATH}/${city}`, label: t(locale, "header.findPlace") },
    { href: "/list-your-pg", label: t(locale, "header.forOwners") },
    { href: "/help", label: t(locale, "header.help") },
  ];
  const cityPicker =
    options.length > 0 ? <CityPicker cities={options} current={city} locale={locale} /> : null;
  const navLink =
    "flex min-h-11 items-center text-small font-medium text-ink no-underline hover:text-ink-hover";

  // A signed-in cue on every screen size: "Hi, Anil" opens the account page.
  const firstName = user?.name?.trim().split(/\s+/)[0];
  const hiChip = user && firstName && (
    <Link
      href="/account"
      data-testid="header-hi"
      aria-label={t(locale, "header.hi", { name: firstName })}
      className="flex h-11 min-w-11 shrink-0 items-center justify-center whitespace-nowrap rounded-chip border border-line-input text-small font-medium text-ink no-underline sm:max-w-[9rem] sm:px-3"
    >
      {/* Narrow phones: a person icon (named "Hi, Anil" for screen readers) so the city stays readable. */}
      <Icon name="user" className="sm:hidden" />
      <span className="truncate max-sm:hidden">{t(locale, "header.hi", { name: firstName })}</span>
    </Link>
  );
  // In the phone menu the links line up with the sheet's other items: no side padding.
  const auth = (marker: boolean) => {
    const linkClass = `${navLink} whitespace-nowrap ${marker ? "px-2" : ""}`;
    return user ? (
      // In the header it is one row; in the phone menu sheet (marker off) a column, so long Telugu words keep the
      // sheet's padding.
      <form
        action={logoutAction}
        className={marker ? "flex items-center gap-1" : "flex flex-col gap-1"}
      >
        {marker && <ShortlistSync />}
        {marker && hiChip}
        <Link href="/bookings" className={linkClass}>
          {t(locale, "bookingsAndVisits")}
        </Link>
        <Link href="/account" className={linkClass}>
          {t(locale, "account.title")}
        </Link>
        {marker && (
          <span className="sr-only" data-testid="logged-in-as">
            {t(locale, "login.loggedInAs", { name: user.name ?? user.phone })}
          </span>
        )}
        <button
          type="submit"
          className="h-11 whitespace-nowrap rounded-chip border border-line-input px-4 text-small font-medium text-ink hover:bg-surface-subtle"
        >
          {t(locale, "logout")}
        </button>
      </form>
    ) : (
      <div className="flex items-center gap-1">
        <Link href="/login" className={`${navLink} px-3`}>
          {t(locale, "login")}
        </Link>
        <Link
          href="/signup"
          className="flex h-11 items-center whitespace-nowrap rounded-chip bg-ink px-5 font-semibold text-surface no-underline hover:bg-ink-hover hover:text-surface"
        >
          {t(locale, "signup")}
        </Link>
      </div>
    );
  };

  return (
    <>
      <HeaderFrame>
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-40 focus:rounded-control focus:bg-surface focus:p-2"
        >
          {t(locale, "nav.skipToContent")}
        </a>
        <div className="page flex h-header items-center gap-3 2xl:gap-4">
          <Link
            href="/"
            className="flex min-h-11 min-w-11 shrink-0 items-center rounded-control no-underline"
            aria-label="NivasGo"
          >
            <HeaderLogo />
          </Link>
          <span className="hidden shrink-0 nav:block">{cityPicker}</span>
          {/* Phones and tablets: the city sits in the header itself, next to the logo. */}
          <span className="min-w-0 nav:hidden">{cityPicker}</span>
          {children}
          <nav
            aria-label={t(locale, "nav.main")}
            className="ml-auto hidden items-center gap-4 whitespace-nowrap nav:flex 2xl:gap-6"
          >
            {nav.map((n) => (
              <Link key={n.href} href={n.href} className={navLink}>
                {n.label}
              </Link>
            ))}
          </nav>
          <div className="hidden items-center gap-2 nav:flex">
            <LanguageMenu current={locale} label={t(locale, "language.switch")} />
            {auth(true)}
          </div>
          <div className="ml-auto flex shrink-0 items-center gap-2 nav:hidden">
            {hiChip}
            <MobileMenu label={t(locale, "header.menu")} closeLabel={t(locale, "header.closeMenu")}>
              <nav aria-label={t(locale, "nav.main")} className="flex flex-col">
                {nav.map((n) => (
                  <Link
                    key={n.href}
                    href={n.href}
                    className="flex min-h-12 items-center border-b border-line type-h3 text-ink no-underline"
                  >
                    {n.label}
                  </Link>
                ))}
              </nav>
              <div className="mt-2 flex flex-col gap-1">
                <span className="text-label text-ink-muted">{t(locale, "language.switch")}</span>
                <LanguageMenu current={locale} label={t(locale, "language.switch")} block />
              </div>
              <div className="mt-auto flex flex-col gap-2 pt-6">
                {user ? (
                  auth(false)
                ) : (
                  <>
                    <Link
                      href="/signup"
                      className="flex h-12 items-center justify-center rounded-chip bg-ink font-semibold text-surface no-underline hover:text-surface"
                    >
                      {t(locale, "signup")}
                    </Link>
                    <Link
                      href="/login"
                      className="flex h-12 items-center justify-center rounded-chip border border-line-input font-semibold text-ink no-underline"
                    >
                      {t(locale, "login")}
                    </Link>
                  </>
                )}
              </div>
            </MobileMenu>
          </div>
        </div>
      </HeaderFrame>
      {passwordPrompt && user && !user.email_verified && user.email && (
        <div className="page relative z-10 py-4">
          <VerifyEmailBanner locale={locale} email={user.email} />
        </div>
      )}
      {passwordPrompt && user?.email_verified && user.password_prompt && (
        <div className="page relative z-10 py-4">
          <PasswordPrompt locale={locale} />
        </div>
      )}
    </>
  );
}
