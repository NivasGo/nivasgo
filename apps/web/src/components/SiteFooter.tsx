import { listCities } from "@nivasgo/api-client";
import { COMPANY, indiaYear, t, type Locale, type MessageKey } from "@nivasgo/i18n";
import Link from "next/link";
import { Logo } from "@/components/Logo";
import { publicClient } from "@/lib/api";
import { KINDS, KIND_PATH } from "@/lib/kinds";

type Col = { title: string; links: { href: string; label: string }[] };

/** Store badges: empty until the apps are public in the stores (then add { label: "Google Play", href }). */
const STORE_LINKS: { label: string; href: string }[] = [];

/**
 * Footer (every public page): ink background, links in white at 72%. Brand + four link columns, then
 * "© <year> NivasGo. Operated by <company>." (year in IST) and Terms · Privacy · Refunds · Transparency. Cities:
 * only those that have live places. App Store / Google Play links stay hidden until the apps are public
 * (STORE_LINKS). No language links (the language menu is in the header). On phones the columns are accordions.
 */
export async function SiteFooter({ locale, city }: { locale: Locale; city: string }) {
  const { data: cities } = await listCities({ client: publicClient(3600) });
  const live = (cities ?? []).filter((c) => c.listings > 0);
  const label = (key: MessageKey) => t(locale, key);
  const cols: Col[] = [
    {
      title: label("header.findPlace"),
      links: KINDS.map((k) => ({ href: `/${KIND_PATH[k]}/${city}`, label: label(`kinds.${k}`) })),
    },
    {
      title: label("footer.owners"),
      links: [
        { href: "/list-your-pg", label: label("listYourPg") },
        { href: "/app", label: label("footer.ownerApp") },
        { href: "/owners/pricing", label: label("footer.pricing") },
        { href: "/owners", label: label("footer.ownerHelp") },
      ],
    },
    {
      title: label("footer.cities"),
      links: live.map((c) => ({
        href: `/places/${c.slug}`,
        label: locale === "te" ? c.name_te : c.name,
      })),
    },
    {
      title: label("header.help"),
      links: [
        { href: "/help", label: label("footer.helpCentre") },
        { href: "/contact", label: label("footer.contact") },
        { href: "/safety", label: label("footer.safety") },
        { href: "/legal/grievance", label: label("legal.nav.grievance") },
        { href: "/delete-account", label: label("deleteAccount.footer") },
      ],
    },
  ];
  const link =
    "flex min-h-11 min-w-11 items-center text-small text-on-ink-muted no-underline hover:text-surface lg:min-h-8";
  // Legal links: padding, not a min width, so short words (e.g. Hindi "शर्तें") keep even gaps around the dots.
  const legalLink =
    "flex min-h-11 items-center px-1.5 text-small text-on-ink-muted no-underline hover:text-surface lg:min-h-8";
  const badge =
    "flex h-11 items-center rounded-control border border-on-ink-line px-3 text-small font-semibold text-surface no-underline hover:text-surface hover:bg-on-ink-line";

  return (
    <footer className="bg-ink pb-16 text-surface md:pb-0 print:hidden">
      <div className="page grid gap-8 py-12 md:grid-cols-[1.4fr_repeat(4,1fr)] md:py-14">
        <div className="flex flex-col gap-4">
          <Link
            href="/"
            aria-label="NivasGo"
            className="flex min-h-11 items-center self-start no-underline"
          >
            <Logo onDark />
          </Link>
          <p className="max-w-72 text-small text-on-ink-muted">{label("footer.tagline")}</p>
          {STORE_LINKS.length > 0 && (
            <div className="flex flex-wrap gap-2" aria-label={label("footer.apps")} role="group">
              {STORE_LINKS.map((s) => (
                <a key={s.label} href={s.href} className={badge} rel="noopener noreferrer">
                  {s.label}
                </a>
              ))}
            </div>
          )}
        </div>
        {cols.map((c) => (
          <div key={c.title}>
            {/* Desktop: a plain column. */}
            <div className="hidden md:block">
              <h2 className="mb-2 text-small font-semibold text-surface">{c.title}</h2>
              <ul>
                {c.links.map((l) => (
                  <li key={l.href}>
                    <Link href={l.href} className={link}>
                      {l.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
            {/* Phone: an accordion. */}
            <details className="group border-b border-on-ink-line md:hidden">
              <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between font-semibold">
                {c.title}
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  aria-hidden="true"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  className="transition-transform group-open:rotate-180"
                >
                  <path d="M6 9l6 6 6-6" />
                </svg>
              </summary>
              <ul className="pb-3">
                {c.links.map((l) => (
                  <li key={l.href}>
                    <Link href={l.href} className={link}>
                      {l.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </details>
          </div>
        ))}
      </div>
      <div className="page flex flex-col gap-2 border-t border-on-ink-line py-6 text-small text-on-ink-muted md:flex-row md:items-center md:justify-between">
        <span>
          {t(locale, "footer.copyright", { year: indiaYear(), company: COMPANY.legalName })}
        </span>
        <nav aria-label={label("legal.nav.title")} className="-mx-1.5 flex flex-wrap items-center">
          <Link href="/legal/terms" className={legalLink}>
            {label("footer.terms")}
          </Link>
          <span aria-hidden>·</span>
          <Link href="/legal/privacy" className={legalLink}>
            {label("footer.privacy")}
          </Link>
          <span aria-hidden>·</span>
          <Link href="/legal/refunds" className={legalLink}>
            {label("footer.refunds")}
          </Link>
          <span aria-hidden>·</span>
          <Link href="/transparency" className={legalLink}>
            {label("footer.transparency")}
          </Link>
        </nav>
      </div>
    </footer>
  );
}
