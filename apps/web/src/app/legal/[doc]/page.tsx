import { t, type MessageKey } from "@nivasgo/i18n";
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
  return (
    <LegalShell
      locale={locale}
      city={city}
      active={`/legal/${doc}`}
      title={t(locale, d.title)}
      version={d.version}
    >
      <p className="text-ink-muted">{t(locale, `legal.${doc}.intro` as MessageKey)}</p>
      <ol className="flex flex-col gap-4">
        {sectionKeys(doc).map((s, i) => (
          <li key={s.h} className="flex flex-col gap-1">
            <h2 className="text-body font-semibold">
              {i + 1}. {t(locale, s.h)}
            </h2>
            <p className="text-ink-muted">{t(locale, s.p)}</p>
          </li>
        ))}
      </ol>
    </LegalShell>
  );
}
