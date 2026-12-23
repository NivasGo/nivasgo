import { t, type Locale, type MessageKey } from "@nivasgo/i18n";
import { safeRedirectPath } from "@nivasgo/web-session/redirect";
import Image from "next/image";
import Link from "next/link";
import { Fragment, type ReactNode } from "react";
import { BottomNav } from "@/components/BottomNav";
import { LanguageMenu } from "@/components/LanguageMenu";
import { OwnerArt } from "@/components/auth/OwnerArt";
import { Logo } from "@/components/Logo";
import { DEFAULT_CITY } from "@/lib/site";

const CHECK = "M5 12.5l4.5 4.5L19 7.5";

/** Frame of the log in, sign up and verify-email pages (approved canvas 2026-12-19).
 *  Laptop: the form centred in the left column (logo and language on top), a rounded panel on the right. Phones:
 *  the same page with a dark header (logo, language, title), the form on a white sheet over it, `footer` pinned
 *  at the bottom of the sheet. `panel`: "reasons" = the room photo (owners: a drawing of a shared room) with a
 *  title and three checks; "signup" = the dark card "One account for everything". The link to the other page
 *  sits under the form (`other`, or the richer `footer`).
 */
export function AuthShell({
  locale,
  title,
  subtitle,
  phoneSubtitle,
  children,
  other,
  footer,
  footerOnLaptop = true,
  topRight,
  panel = "reasons",
  audience = "tenant",
  city = DEFAULT_CITY,
}: {
  locale: Locale;
  title: MessageKey;
  /** Under the title on laptops, and on phones unless `phoneSubtitle` is given. */
  subtitle?: MessageKey;
  phoneSubtitle?: MessageKey;
  children: ReactNode;
  other?: { question: MessageKey; href: string; text: MessageKey };
  /** Links under the form: after a divider on laptops, pinned to the bottom of the sheet on phones. */
  footer?: ReactNode;
  /** false: the footer is for phones only (sign up: "Have an account?" is top right on laptops). */
  footerOnLaptop?: boolean;
  /** Laptop only: next to the language menu, e.g. "Have an account? Log in". */
  topRight?: ReactNode;
  panel?: "reasons" | "signup";
  /** owner: the shared-room drawing instead of the room photo (owner walk fixes 2026-12-07). */
  audience?: "tenant" | "owner";
  /** The city the phone bottom bar's Search tab opens. */
  city?: string;
}) {
  const owner = audience === "owner";
  const wide = panel === "signup";
  return (
    <div className="flex min-h-dvh flex-col bg-surface lg:flex-row">
      <div className="flex min-w-0 flex-1 flex-col lg:px-14">
        <header className="sticky top-0 z-30 flex h-header items-center justify-between bg-ink px-5 text-surface lg:static lg:bg-transparent lg:px-0 lg:text-ink">
          <Link href="/" className="flex min-h-11 items-center no-underline" aria-label="NivasGo">
            <span className="lg:hidden">
              <Logo onDark height={26} />
            </span>
            <span className="hidden lg:block">
              <Logo />
            </span>
          </Link>
          <div className="flex items-center gap-4">
            {topRight && <div className="hidden text-ink-muted lg:block">{topRight}</div>}
            <LanguageMenu current={locale} label={t(locale, "language.switch")} outline />
          </div>
        </header>
        <div className="flex flex-1 flex-col lg:items-center lg:justify-center lg:py-8">
          <div
            className={`flex w-full flex-1 flex-col lg:flex-none ${wide ? "lg:max-w-[27.5rem]" : "lg:max-w-[26.25rem]"}`}
          >
            <div className="flex flex-col gap-1 bg-ink px-5 pb-8 pt-2 text-surface lg:gap-1.5 lg:bg-transparent lg:px-0 lg:pb-5 lg:pt-0 lg:text-ink">
              <h1 className="type-h1">{t(locale, title)}</h1>
              {subtitle && (
                <p
                  className={`text-on-ink-muted lg:text-ink-muted ${phoneSubtitle ? "hidden lg:block" : ""}`}
                >
                  {t(locale, subtitle)}
                </p>
              )}
              {phoneSubtitle && (
                <p className="text-on-ink-muted lg:hidden">{t(locale, phoneSubtitle)}</p>
              )}
            </div>
            <main
              id="main"
              className="relative -mt-4 flex flex-1 flex-col gap-5 rounded-t-panel bg-surface px-5 pb-24 pt-7 lg:pb-0 lg:mt-0 lg:flex-none lg:px-0 lg:pt-0"
            >
              {children}
              {other && (
                <p className="flex flex-wrap items-center gap-1 text-ink-muted">
                  {t(locale, other.question)}
                  <Link
                    href={other.href}
                    className="flex min-h-11 items-center font-semibold text-accent-text"
                  >
                    {t(locale, other.text)}
                  </Link>
                </p>
              )}
              {footer && (
                <div
                  className={`mt-auto flex flex-col gap-3 lg:mt-0 ${footerOnLaptop ? "lg:border-t lg:border-line lg:pt-5" : "lg:hidden"}`}
                >
                  {footer}
                </div>
              )}
              {!owner && <LegalLinks locale={locale} />}
            </main>
          </div>
        </div>
      </div>
      {!owner && <BottomNav locale={locale} active="account" city={city} />}
      <aside
        className={`relative m-4 ml-0 hidden overflow-hidden rounded-hero lg:block lg:w-[42%] ${wide ? "bg-ink xl:w-[35rem]" : "xl:w-[37.5rem]"}`}
        aria-hidden
      >
        {wide ? <SignupPanel locale={locale} /> : <ReasonsPanel locale={locale} owner={owner} />}
      </aside>
    </div>
  );
}

/** Terms, Privacy, Grievance officer, Contact and Help under the form (the footer links of every tenant page). */
function LegalLinks({ locale }: { locale: Locale }) {
  const links: [string, MessageKey][] = [
    ["/legal/terms", "footer.terms"],
    ["/legal/privacy", "footer.privacy"],
    ["/legal/grievance", "legal.nav.grievance"],
    ["/contact", "footer.contact"],
    ["/help", "header.help"],
  ];
  return (
    <nav
      aria-label={t(locale, "legal.nav.title")}
      className="flex flex-wrap gap-x-4 text-small lg:hidden"
    >
      {links.map(([href, key], i) => (
        <Fragment key={href}>
          {/* On phones the five links split 3 + 2, never four and a lone one. */}
          {i === 3 && <span aria-hidden className="basis-full sm:hidden" />}
          <Link
            href={href}
            className="flex min-h-11 min-w-11 items-center justify-center font-medium text-accent-text"
          >
            {t(locale, key)}
          </Link>
        </Fragment>
      ))}
    </nav>
  );
}

function ReasonsPanel({ locale, owner }: { locale: Locale; owner: boolean }) {
  const reasons: MessageKey[] = [
    "auth.panel.verified",
    "auth.panel.availability",
    "auth.panel.brokerage",
  ];
  return (
    <>
      {owner ? (
        <OwnerArt className="absolute inset-0 size-full" />
      ) : (
        <Image src={PHOTO} alt="" fill sizes="50vw" priority unoptimized className="object-cover" />
      )}
      <div className="absolute inset-x-0 bottom-0 flex flex-col gap-3.5 bg-overlay-strong p-10 text-surface">
        <p className="type-h2">{t(locale, "auth.panel.title")}</p>
        <ul className="flex flex-col gap-2 text-on-ink-muted">
          {reasons.map((r) => (
            <li key={r} className="flex items-center gap-2.5">
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                className="shrink-0 text-accent-on-ink"
              >
                <path d={CHECK} />
              </svg>
              {t(locale, r)}
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}

function SignupPanel({ locale }: { locale: Locale }) {
  const items: { icon: string; title: MessageKey; text: MessageKey }[] = [
    {
      icon: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-3.5-3.5",
      title: "signup.panel.tenants",
      text: "signup.panel.tenantsText",
    },
    {
      icon: "M4 20V10l8-6 8 6v10M10 20v-6h4v6",
      title: "signup.panel.owners",
      text: "signup.panel.ownersText",
    },
    {
      icon: "M8 11V8a4 4 0 0 1 8 0v3M7 11h10a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2z",
      title: "signup.panel.privacy",
      text: "signup.panel.privacyText",
    },
  ];
  return (
    <div className="absolute inset-0 flex flex-col justify-end gap-7 p-12 text-surface">
      <p className="type-h2">{t(locale, "signup.panel.title")}</p>
      <ul className="flex flex-col gap-5">
        {items.map((i) => (
          <li key={i.title} className="flex gap-4">
            <span className="flex size-11 shrink-0 items-center justify-center rounded-control bg-on-ink-line text-accent-on-ink">
              <svg
                width="22"
                height="22"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              >
                <path d={i.icon} />
              </svg>
            </span>
            <span className="flex flex-col">
              <b className="font-semibold">{t(locale, i.title)}</b>
              <span className="text-on-ink-muted">{t(locale, i.text)}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// A bright room, no people (docs/design/photos, processed by apps/api/scripts/site_photos.py).
const PHOTO = "/site/room-white-linen.webp";

/** A same-site path to go back to after logging in, or undefined. */
/** Only a path on this site (no open redirect): packages/web-session/src/redirect.ts, unit-tested. */
export function safeNext(next: string | undefined): string | undefined {
  return safeRedirectPath(next);
}

export const withNext = (path: string, next?: string) =>
  next ? `${path}?next=${encodeURIComponent(next)}` : path;
