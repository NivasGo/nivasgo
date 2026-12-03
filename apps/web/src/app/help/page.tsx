import { t, type Locale } from "@nivasgo/i18n";
import type { Metadata } from "next";
import Link from "next/link";
import { HelpCentre, type HelpTopic } from "@/components/HelpCentre";
import { Icon } from "@/components/icons";
import { PublicShell } from "@/components/PublicShell";
import { HELP_TOPICS, POPULAR, summaryKey, titleKey, topicKey } from "@/lib/help";
import { getLocale } from "@/lib/locale";
import { getCity } from "@/lib/site";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return {
    title: t(locale, "footer.helpCentre"),
    description: t(locale, "help.intro"),
    alternates: { canonical: "/help" },
  };
}

const article = (locale: Locale, slug: string) => ({
  slug,
  title: t(locale, titleKey(slug)),
  summary: t(locale, summaryKey(slug)),
});

/**
 * Help centre (section 3a): "How can we help?" with a search over the articles, two tabs (Looking for a
 * place | Property owners) of topic cards with their top three questions, the popular questions, and a
 * contact card. Articles: /help/<slug>. Content width 80rem (an index page, not a reading page).
 */
export default async function HelpPage() {
  const locale = await getLocale();
  const city = await getCity();
  const topics: HelpTopic[] = HELP_TOPICS.map((topic) => ({
    id: topic.id,
    audience: topic.audience,
    icon: topic.icon,
    title: t(locale, topicKey(topic.id)),
    articles: topic.articles.map((slug) => article(locale, slug)),
  }));
  const card = "flex flex-col gap-2 rounded-card border border-line bg-surface p-5";
  return (
    <PublicShell locale={locale} city={city} muted>
      <div className="page flex flex-col gap-section py-10 md:py-14">
        <header className="mx-auto flex w-full max-w-[46rem] flex-col gap-5 text-center">
          <h1 className="type-h1">{t(locale, "help.heading")}</h1>
          <p className="text-lead text-ink-muted">{t(locale, "help.intro")}</p>
        </header>

        <div className="mx-auto w-full max-w-[60rem]">
          <HelpCentre
            topics={topics}
            labels={{
              search: t(locale, "help.search.label"),
              placeholder: t(locale, "help.search.placeholder"),
              none: t(locale, "help.search.none"),
              count: t(locale, "help.search.count"),
              tabs: t(locale, "help.tabs"),
              tenant: t(locale, "help.tab.tenant"),
              owner: t(locale, "help.tab.owner"),
            }}
            ownerExtras={
              <div id="owners" className="grid gap-4 md:grid-cols-2">
                <section id="owner-app" className={card}>
                  <h2 className="type-h3">{t(locale, "footer.ownerApp")}</h2>
                  <p className="text-ink-muted">{t(locale, "help.ownerApp.body")}</p>
                  <Link href="/app" className="flex min-h-11 items-center self-start font-semibold">
                    {t(locale, "footer.ownerApp")} →
                  </Link>
                </section>
                <section id="pricing" className={card}>
                  <h2 className="type-h3">{t(locale, "footer.pricing")}</h2>
                  <p className="text-ink-muted">{t(locale, "help.pricing.body")}</p>
                  <Link
                    href="/owners/pricing"
                    className="flex min-h-11 items-center self-start font-semibold"
                  >
                    {t(locale, "footer.pricing")} →
                  </Link>
                </section>
              </div>
            }
          />
        </div>

        <section
          className="mx-auto flex w-full max-w-[60rem] flex-col gap-4"
          aria-labelledby="popular-h"
        >
          <h2 id="popular-h" className="type-h2">
            {t(locale, "help.popular")}
          </h2>
          <div className="flex flex-col divide-y divide-line rounded-card border border-line bg-surface">
            {POPULAR.map((slug) => {
              const a = article(locale, slug);
              return (
                <details key={slug} className="group">
                  <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 px-5 font-semibold">
                    {a.title}
                    <svg
                      width="20"
                      height="20"
                      viewBox="0 0 24 24"
                      aria-hidden="true"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      className="shrink-0 transition-transform group-open:rotate-180"
                    >
                      <path d="m6 9 6 6 6-6" />
                    </svg>
                  </summary>
                  <div className="flex flex-col gap-2 px-5 pb-5">
                    <p className="text-ink-muted">{a.summary}</p>
                    <Link
                      href={`/help/${slug}`}
                      className="flex min-h-11 items-center self-start font-semibold"
                    >
                      {t(locale, "help.readMore")} →
                    </Link>
                  </div>
                </details>
              );
            })}
          </div>
        </section>

        <section
          id="contact"
          aria-labelledby="contact-h"
          className="mx-auto flex w-full max-w-[60rem] scroll-mt-[calc(var(--spacing-header)+1rem)] flex-col items-start gap-3 rounded-panel bg-ink p-6 text-surface md:flex-row md:items-center md:justify-between md:p-8"
        >
          <div className="flex items-start gap-4">
            <span className="flex size-11 shrink-0 items-center justify-center rounded-control bg-on-ink-line">
              <Icon name="warden" size={22} />
            </span>
            <div className="flex flex-col gap-1">
              <h2 id="contact-h" className="type-h3">
                {t(locale, "help.contactCard.title")}
              </h2>
              <p className="max-w-[40rem] text-on-ink-muted">{t(locale, "help.contact.body")}</p>
            </div>
          </div>
          <Link
            href="/legal/grievance"
            className="flex h-12 shrink-0 items-center rounded-chip bg-surface px-6 font-semibold text-ink no-underline hover:bg-surface-subtle hover:text-ink"
          >
            {t(locale, "legal.nav.grievance")}
          </Link>
        </section>
      </div>
    </PublicShell>
  );
}
