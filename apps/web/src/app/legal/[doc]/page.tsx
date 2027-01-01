import { COMPANY, t, type MessageKey } from "@nivasgo/i18n";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LegalShell } from "@/components/LegalShell";
import { isLegalDoc, LEGAL_DOCS, sectionKeys } from "@/lib/legal";
import { getLocale } from "@/lib/locale";
import { getCity } from "@/lib/site";

type Props = { params: Promise<{ doc: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { doc } = await params;
  if (!isLegalDoc(doc)) return {};
  const locale = await getLocale();
  return {
    title: t(locale, LEGAL_DOCS[doc].title),
    description: t(locale, `legal.${doc}.intro` as MessageKey),
    alternates: { canonical: `/legal/${doc}` },
  };
}

/** Terms of use, Privacy policy, Refunds and cancellations (drafts until counsel signs off). */
export default async function LegalPage({ params }: Props) {
  const { doc } = await params;
  if (!isLegalDoc(doc)) notFound();
  const locale = await getLocale();
  const city = await getCity();
  const d = LEGAL_DOCS[doc];
  const sections = sectionKeys(doc).map((s, i) => ({ id: `s${i + 1}`, ...s }));
  return (
    <LegalShell
      locale={locale}
      city={city}
      active={`/legal/${doc}`}
      title={t(locale, d.title)}
      version={d.version}
      sections={sections.map((s) => ({ id: s.id, title: t(locale, s.h) }))}
      summary={Array.from(
        { length: SUMMARY[doc] },
        (_, i) => `legal.${doc}.summary.${i + 1}` as MessageKey,
      )}
    >
      <p className="text-ink-muted">{t(locale, `legal.${doc}.intro` as MessageKey)}</p>
      {sections.map((s, i) => (
        <section
          key={s.id}
          id={s.id}
          aria-labelledby={`${s.id}-h`}
          className="flex scroll-mt-[calc(var(--spacing-header)+1rem)] flex-col gap-2"
        >
          <h2 id={`${s.id}-h`} className="group flex items-baseline gap-2 type-h3">
            <span className="tabular-nums">{i + 1}.</span>
            {t(locale, s.h)}
            <a
              href={`#${s.id}`}
              aria-label={t(locale, "legal.sectionLink")}
              // Section link: shown on hover or keyboard focus only (always-on, it read as a stray "#" after every heading).
              className="hidden min-h-11 min-w-11 items-center justify-center text-ink-subtle no-underline opacity-0 group-hover:opacity-100 focus-visible:opacity-100 print:hidden [@media(hover:hover)]:inline-flex"
            >
              #
            </a>
          </h2>
          <p>{t(locale, s.p, { company: COMPANY.legalName })}</p>
        </section>
      ))}
    </LegalShell>
  );
}

// Bullets in each document's "Summary in plain words" (legal.<doc>.summary.1..n).
const SUMMARY: Record<keyof typeof LEGAL_DOCS, number> = { terms: 5, privacy: 5, refunds: 4 };
