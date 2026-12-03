import { listShortlist, listingCards } from "@nivasgo/api-client";
import { errorMessage, t } from "@nivasgo/i18n";
import { WEB_SESSION, currentUser, sessionClient } from "@nivasgo/web-session";
import type { Metadata } from "next";
import Link from "next/link";
import { DeviceShortlist } from "@/components/DeviceShortlist";
import { ResultRow } from "@/components/ListingCards";
import { PublicShell } from "@/components/PublicShell";
import { publicClient } from "@/lib/api";
import { getLocale } from "@/lib/locale";
import { getCity } from "@/lib/site";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "shortlist.title"), robots: { index: false, follow: false } };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The shortlist. Logged in: the account's. Visitors: the one kept on this device (its ids come in the
 * URL from the browser; they are property ids, not personal data), with a nudge to log in to keep it.
 */
export default async function ShortlistPage({
  searchParams,
}: {
  searchParams: Promise<{ cursor?: string; ids?: string }>;
}) {
  const locale = await getLocale();
  const city = await getCity();
  const user = await currentUser(WEB_SESSION);
  const { cursor, ids: rawIds } = await searchParams;

  if (!user) {
    const ids = (rawIds ?? "")
      .split(",")
      .filter((id) => UUID.test(id))
      .slice(0, 100);
    const { data: cards } = ids.length
      ? await listingCards({ client: publicClient(0), query: { ids } })
      : { data: [] };
    return (
      <PublicShell locale={locale} city={city} tab="shortlist" muted>
        <DeviceShortlist shown={ids} />
        <div className="mx-auto flex max-w-[60rem] flex-col gap-4 px-4 py-6 sm:px-6">
          <h1 className="type-h1">{t(locale, "shortlist.title")}</h1>
          <p className="text-ink-muted">{t(locale, "shortlist.deviceNote")}</p>
          <Link
            href="/login?next=/shortlist"
            className="flex h-11 items-center self-start rounded-chip bg-ink px-5 font-semibold text-surface no-underline hover:text-surface hover:bg-ink-hover"
          >
            {t(locale, "login")}
          </Link>
          {(cards ?? []).length === 0 ? (
            <p className="text-ink-muted">{t(locale, "shortlist.empty")}</p>
          ) : (
            <ul className="flex flex-col gap-3">
              {(cards ?? []).map((card) => (
                <li key={card.id}>
                  <ResultRow card={card} locale={locale} saved />
                </li>
              ))}
            </ul>
          )}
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
      <div className="mx-auto flex max-w-[60rem] flex-col gap-4 px-4 py-6 sm:px-6">
        <h1 className="type-h1">{t(locale, "shortlist.title")}</h1>
        {!data ? (
          <p role="alert" className="text-ink-muted">
            {errorMessage(locale, (error as { code?: string } | undefined)?.code ?? "generic")}
          </p>
        ) : data.items.length === 0 ? (
          <p className="text-ink-muted">{t(locale, "shortlist.empty")}</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {data.items.map((item) => (
              <li key={item.property_id} className="flex flex-col gap-1">
                {(!item.listed || !item.fresh) && (
                  <span className="self-start rounded-chip bg-warn-bg px-2 py-0.5 text-small text-warn-text">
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
            className="flex h-11 items-center self-center rounded-chip bg-ink px-4 font-semibold text-surface no-underline hover:text-surface hover:bg-ink-hover"
          >
            {t(locale, "search.next")} ›
          </Link>
        )}
      </div>
    </PublicShell>
  );
}
