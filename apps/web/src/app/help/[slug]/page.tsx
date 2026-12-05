import { apiLanguage, t } from "@nivasgo/i18n";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { HelpFeedback } from "@/components/HelpFeedback";
import { Markdown } from "@/components/Markdown";
import { PublicShell } from "@/components/PublicShell";
import { ARTICLES, articleSource, summaryKey, titleKey, topicKey, topicOf } from "@/lib/help";
import { getLocale } from "@/lib/locale";
import { getCity } from "@/lib/site";

type Props = { params: Promise<{ slug: string }> };

export function generateStaticParams() {
  return ARTICLES.map((slug) => ({ slug }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  if (!ARTICLES.includes(slug)) return {};
  const locale = await getLocale();
  return {
    title: t(locale, titleKey(slug)),
    description: t(locale, summaryKey(slug)),
    alternates: { canonical: `/help/${slug}` },
  };
}

/** One help article: a 46rem reading column, the answer, "Was this helpful?", more in the same topic. */
export default async function HelpArticle({ params }: Props) {
  const { slug } = await params;
  const topic = topicOf(slug);
  const locale = await getLocale();
  const source = topic ? await articleSource(locale, slug) : null;
  if (!topic || source === null) notFound();
  const city = await getCity();
  const others = topic.articles.filter((s) => s !== slug);
  return (
    <PublicShell locale={locale} city={city}>
      <article className="page flex max-w-[46rem] flex-col gap-6 py-10 md:py-14">
        <nav aria-label={t(locale, "breadcrumb")} className="text-small text-ink-muted">
          <ol className="flex flex-wrap items-center gap-x-1 [&_a]:inline-flex [&_a]:min-h-11 [&_a]:min-w-11 [&_a]:items-center [&_a]:justify-center">
            <li>
              <Link href="/help" className="text-ink-muted">
                {t(locale, "footer.helpCentre")}
              </Link>
            </li>
            <li aria-hidden="true">›</li>
            <li>
              <Link href={`/help#${topic.id}`} className="text-ink-muted">
                {t(locale, topicKey(topic.id))}
              </Link>
            </li>
          </ol>
        </nav>
        <header className="flex flex-col gap-3">
          <h1 className="type-h1">{t(locale, titleKey(slug))}</h1>
          <p className="text-lead text-ink-muted">{t(locale, summaryKey(slug))}</p>
        </header>
        <div className="text-body leading-relaxed">
          <Markdown source={source} />
        </div>
        <HelpFeedback
          slug={slug}
          language={locale === "hi" ? "hi" : apiLanguage(locale)}
          labels={{
            question: t(locale, "help.feedback.question"),
            yes: t(locale, "help.feedback.yes"),
            no: t(locale, "help.feedback.no"),
            thanks: t(locale, "help.feedback.thanks"),
          }}
        />
        <section aria-labelledby="more-h" className="flex flex-col gap-2 border-t border-line pt-6">
          <h2 id="more-h" className="type-h3">
            {t(locale, "help.more", { topic: t(locale, topicKey(topic.id)) })}
          </h2>
          <ul className="flex flex-col">
            {others.map((s) => (
              <li key={s}>
                <Link href={`/help/${s}`} className="flex min-h-11 items-center font-medium">
                  {t(locale, titleKey(s))} →
                </Link>
              </li>
            ))}
          </ul>
        </section>
      </article>
    </PublicShell>
  );
}
