import { t, type MessageKey } from "@nivasgo/i18n";
import type { Metadata } from "next";
import Link from "next/link";
import { Icon } from "@/components/icons";
import { PublicShell } from "@/components/PublicShell";
import { getLocale } from "@/lib/locale";
import { getCity, ownerPricingNote } from "@/lib/site";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return {
    title: t(locale, "pricing.title"),
    description: t(locale, "pricing.lead"),
    alternates: { canonical: "/owners/pricing" },
  };
}

/**
 * Pricing for owners (section 3d). The platform fee is off, so: no charge while we launch, and what is
 * included. A future announcement comes only from config (OWNER_PRICING_NOTE); no price is written here.
 */
export default async function PricingPage() {
  const locale = await getLocale();
  const city = await getCity();
  const note = ownerPricingNote();
  return (
    <PublicShell locale={locale} city={city} muted>
      <div className="page flex max-w-[46rem] flex-col gap-8 py-10 md:py-14">
        <header className="flex flex-col gap-3">
          <p className="text-label text-accent-text">{t(locale, "pricing.title")}</p>
          <h1 className="type-h1">{t(locale, "pricing.launch")}</h1>
          <p className="text-lead text-ink-muted">{t(locale, "pricing.lead")}</p>
        </header>
        {note && (
          <p role="note" className="rounded-card border border-line bg-surface p-4">
            {t(locale, "pricing.note", { note })}
          </p>
        )}
        <section
          aria-labelledby="inc-h"
          className="flex flex-col gap-4 rounded-panel bg-surface p-6 md:p-8"
        >
          <h2 id="inc-h" className="type-h2">
            {t(locale, "pricing.included")}
          </h2>
          <ul className="flex flex-col gap-3">
            {[1, 2, 3, 4, 5, 6].map((i) => (
              <li key={i} className="flex gap-3">
                <Icon name="check" size={20} className="mt-0.5 shrink-0 text-available" />
                {t(locale, `pricing.inc.${i}` as MessageKey)}
              </li>
            ))}
          </ul>
        </section>
        <p className="text-ink-muted">{t(locale, "pricing.future")}</p>
        <div className="flex flex-wrap gap-3">
          <Link
            href="/list-your-pg"
            className="flex h-12 items-center rounded-chip bg-ink px-6 font-semibold text-surface no-underline hover:bg-ink-hover hover:text-surface"
          >
            {t(locale, "listYourPg")}
          </Link>
          <Link
            href="/owners"
            className="flex h-12 items-center rounded-chip border border-line-input bg-surface px-6 font-semibold text-ink no-underline hover:bg-surface-subtle"
          >
            {t(locale, "footer.owners")}
          </Link>
        </div>
      </div>
    </PublicShell>
  );
}
