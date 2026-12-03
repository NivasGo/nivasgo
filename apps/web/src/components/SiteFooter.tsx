import { t, type Locale } from "@nivasgo/i18n";
import Link from "next/link";
import { LanguageSwitch } from "@/components/LanguageSwitch";

const POPULAR = [
  { href: "/pg/hyderabad/gachibowli/girls", girls: true, en: "Gachibowli", te: "గచ్చిబౌలి" },
  { href: "/pg/hyderabad/ameerpet", girls: false, en: "Ameerpet", te: "అమీర్‌పేట్" },
  { href: "/pg/hyderabad/madhapur", girls: false, en: "Madhapur", te: "మాదాపూర్" },
  { href: "/pg/vijayawada/benz-circle", girls: false, en: "Benz Circle", te: "బెంజ్ సర్కిల్" },
];

const CITIES = [
  { href: "/places/hyderabad", en: "Hyderabad", te: "హైదరాబాద్" },
  { href: "/places/vijayawada", en: "Vijayawada", te: "విజయవాడ" },
];

const LEGAL = [
  { href: "/legal/terms", key: "legal.nav.terms" },
  { href: "/legal/privacy", key: "legal.nav.privacy" },
  { href: "/legal/refunds", key: "legal.nav.refunds" },
  { href: "/legal/grievance", key: "legal.nav.grievance" },
] as const;

/** Footer. Only links to pages that exist. */
export function SiteFooter({ locale }: { locale: Locale }) {
  const link = "flex min-h-11 items-center text-ink-muted no-underline hover:text-ink sm:min-h-6";
  return (
    <footer className="border-t border-line bg-surface-subtle pb-16 md:pb-0">
      <div className="mx-auto grid max-w-[1200px] grid-cols-2 gap-6 px-4 py-8 text-small sm:px-6 md:grid-cols-4">
        <div className="flex flex-col gap-1">
          <b>{t(locale, "footer.forTenants")}</b>
          <Link href="/search?city=hyderabad" className={link}>
            {t(locale, "search")}
          </Link>
          <Link href="/shortlist" className={link}>
            {t(locale, "nav.shortlist")}
          </Link>
          <Link href="/transparency" className={link}>
            {t(locale, "tp.title")}
          </Link>
        </div>
        <div className="flex flex-col gap-1">
          <b>{t(locale, "footer.forOwners")}</b>
          <Link href="/list-your-pg" className={link}>
            {t(locale, "listYourPg")}
          </Link>
        </div>
        <div className="flex flex-col gap-1">
          <b>{t(locale, "footer.popular")}</b>
          {POPULAR.map((p) => {
            const place = locale === "te" ? p.te : p.en;
            return (
              <Link key={p.href} href={p.href} className={link}>
                {t(locale, p.girls ? "footer.girlsPgIn" : "footer.pgIn", { place })}
              </Link>
            );
          })}
        </div>
        <div className="flex flex-col gap-1">
          <b>{t(locale, "footer.cities")}</b>
          {CITIES.map((c) => (
            <Link key={c.href} href={c.href} className={link}>
              {locale === "te" ? c.te : c.en}
            </Link>
          ))}
          <span className="sm:hidden">
            <LanguageSwitch current={locale} label={t(locale, "language.switch")} />
          </span>
        </div>
      </div>
      <nav
        aria-label={t(locale, "legal.nav.title")}
        className="mx-auto flex max-w-[1200px] flex-wrap gap-x-4 border-t border-line px-4 text-small sm:px-6"
      >
        {LEGAL.map((l) => (
          <Link key={l.href} href={l.href} className={link}>
            {t(locale, l.key)}
          </Link>
        ))}
      </nav>
      <div className="mx-auto flex max-w-[1200px] justify-between border-t border-line px-4 py-4 text-small text-ink-muted sm:px-6">
        <span>{t(locale, "footer.copyright", { year: new Date().getFullYear() })}</span>
        <span>Hyderabad · Vijayawada</span>
      </div>
    </footer>
  );
}
