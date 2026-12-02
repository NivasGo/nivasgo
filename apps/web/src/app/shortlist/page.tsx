import { listShortlist } from "@nivasgo/api-client";
import { errorMessage, t } from "@nivasgo/i18n";
import { WEB_SESSION, currentUser, sessionClient } from "@nivasgo/web-session";
import type { Metadata } from "next";
import Link from "next/link";
import { ResultRow } from "@/components/ListingCards";
import { PublicShell } from "@/components/PublicShell";
import { getLocale } from "@/lib/locale";
import { getCity } from "@/lib/site";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "shortlist.title"), robots: { index: false, follow: false } };
}

/** The signed-in person's shortlist; visitors are asked to log in. */
export default async function ShortlistPage({
  searchParams,
}: {
  searchParams: Promise<{ cursor?: string }>;
}) {
  const locale = await getLocale();
  const city = await getCity();
  const user = await currentUser(WEB_SESSION);
  const { cursor } = await searchParams;

  if (!user) {
    return (
      <PublicShell locale={locale} city={city} tab="shortlist">
        <div className="mx-auto flex max-w-[560px] flex-col items-start gap-3 px-4 py-16">
          <h1 className="text-title font-bold">{t(locale, "shortlist.loginTitle")}</h1>
          <Link
            href="/login?next=/shortlist"
            className="flex h-11 items-center rounded-control bg-teal-700 px-5 font-semibold text-ground no-underline hover:text-ground"
          >
            {t(locale, "login")}
          </Link>
        </div>
      </PublicShell>
    );
  }

  const { data, error } = await listShortlist({
    client: await sessionClient(WEB_SESSION),
    query: { cursor, limit: 20 },
  });

  return (
    <PublicShell locale={locale} city={city} tab="shortlist" muted>
      <div className="mx-auto flex max-w-[960px] flex-col gap-4 px-4 py-6 sm:px-6">
        <h1 className="text-title font-bold">{t(locale, "shortlist.title")}</h1>
        {!data ? (
          <p role="alert" className="text-ink-700">
            {errorMessage(locale, (error as { code?: string } | undefined)?.code ?? "generic")}
          </p>
        ) : data.items.length === 0 ? (
          <p className="text-ink-700">{t(locale, "shortlist.empty")}</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {data.items.map((item) => (
              <li key={item.property_id} className="flex flex-col gap-1">
                {(!item.listed || !item.fresh) && (
                  <span className="self-start rounded-chip bg-warn-bg px-2 py-0.5 text-caption text-warn-text">
                    {!item.listed
                      ? t(locale, "shortlist.notListed")
                      : t(locale, "listing.stale.title")}
                  </span>
                )}
                <ResultRow card={item.listing} locale={locale} saved />
              </li>
            ))}
          </ul>
        )}
        {data?.next_cursor && (
          <Link
            href={`/shortlist?cursor=${encodeURIComponent(data.next_cursor)}`}
            className="flex h-11 items-center self-center rounded-control bg-teal-700 px-4 font-semibold text-ground no-underline hover:text-ground"
          >
            {t(locale, "search.next")} ›
          </Link>
        )}
      </div>
    </PublicShell>
  );
}
