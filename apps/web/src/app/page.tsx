import { listCities, listLocalities, searchListings } from "@nivasgo/api-client";
import { bedsAvailableText, t, type Locale } from "@nivasgo/i18n";
import type { Metadata } from "next";
import Link from "next/link";
import { BottomNav } from "@/components/BottomNav";
import { HomeSearch } from "@/components/HomeSearch";
import { ListingTile } from "@/components/ListingCards";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import { publicClient } from "@/lib/api";
import { getLocale } from "@/lib/locale";
import { searchHref } from "@/lib/search";
import { savedIds } from "@/lib/shortlist";
import { DEFAULT_CITY, getCity, siteUrl } from "@/lib/site";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return {
    title: { absolute: t(locale, "seo.siteTitle") },
    description: t(locale, "home.subtitle"),
    alternates: { canonical: `${siteUrl()}/` },
  };
}

function countText(locale: Locale, n: number) {
  if (n === 0) return t(locale, "home.pgCountNone");
  return n === 1 ? t(locale, "home.pgCountOne") : t(locale, "home.pgCount", { count: n });
}

// Home (docs/design/screens/web/Home.dc.html).
export default async function HomePage() {
  const locale = await getLocale();
  const client = publicClient();
  const { data: cities } = await listCities({ client });
  const wanted = await getCity();
  const city =
    cities?.find((c) => c.slug === wanted) ?? cities?.find((c) => c.slug === DEFAULT_CITY);
  const slug = city?.slug ?? DEFAULT_CITY;
  const cityLabel = city ? (locale === "te" ? city.name_te : city.name) : "Hyderabad";
  const [{ data: localities }, { data: results, error }, saved] = await Promise.all([
    listLocalities({ client, path: { city: slug } }),
    searchListings({ client, query: { city: slug, limit: 8 } }),
    savedIds(),
  ]);
  const popular = (localities ?? []).filter((l) => l.popular);
  const name = (l: { name: string; name_te?: string | null }) =>
    locale === "te" && l.name_te ? l.name_te : l.name;

  return (
    <>
      <SiteHeader locale={locale} city={slug} />
      <main id="main" className="pb-16 md:pb-0">
        <section className="border-b border-line-hero bg-ground-hero">
          <div className="mx-auto flex max-w-[1200px] flex-col gap-8 px-4 py-8 sm:px-6 md:flex-row md:items-center md:py-10">
            <div className="flex min-w-0 flex-1 flex-col gap-4">
              <div>
                <h1 className="text-[26px] font-bold leading-tight tracking-[-0.02em] sm:text-display">
                  {t(locale, "home.titleCity", { city: cityLabel })}
                </h1>
                <p className="mt-1.5 text-[15px] text-ink-700">{t(locale, "home.subtitle")}</p>
              </div>
              <HomeSearch city={slug} locale={locale} />
              {popular.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 text-ink-700">
                  {t(locale, "home.popular")}
                  {popular.slice(0, 6).map((l) => (
                    <Link
                      key={l.slug}
                      href={`/pg/${slug}/${l.slug}`}
                      className="flex min-h-11 items-center rounded-chip border border-line-input bg-ground px-3 text-[13px] text-ink-900 no-underline sm:min-h-[30px]"
                    >
                      {name(l)}
                    </Link>
                  ))}
                </div>
              )}
            </div>
            {city && city.available_beds > 0 && (
              <div className="rounded-card bg-ground p-5 shadow-[0_2px_8px_rgba(27,31,36,0.12)] md:w-[260px]">
                <b className="block text-[22px] text-available">
                  {bedsAvailableText(locale, city.available_beds)}
                </b>
                <span className="text-ink-600">
                  {t(locale, "home.inCityToday", { city: cityLabel })}
                </span>
              </div>
            )}
          </div>
        </section>

        <section className="mx-auto flex max-w-[1200px] flex-col gap-4 px-4 pb-2 pt-8 sm:px-6">
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="text-[20px] font-bold">
              {t(locale, "home.bedsIn", { city: cityLabel })}
            </h2>
            {results && results.total_listings > 0 && (
              <Link href={searchHref({ city: slug })} className="font-semibold">
                {t(locale, "home.seeAll", { count: results.total_listings })}
              </Link>
            )}
          </div>
          {error || !results ? (
            <p role="alert" className="text-ink-700">
              {t(locale, "search.error")}
            </p>
          ) : results.items.length === 0 ? (
            <p className="text-ink-700">{t(locale, "home.noListings", { city: cityLabel })}</p>
          ) : (
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
              {results.items.map((card) => (
                <ListingTile key={card.id} card={card} locale={locale} saved={saved.has(card.id)} />
              ))}
            </div>
          )}
        </section>

        {(localities ?? []).length > 0 && (
          <section className="mx-auto flex max-w-[1200px] flex-col gap-3.5 px-4 py-8 sm:px-6">
            <h2 className="text-[20px] font-bold">{t(locale, "home.popularLocalities")}</h2>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
              {(localities ?? []).slice(0, 12).map((l) => (
                <Link
                  key={l.slug}
                  href={`/pg/${slug}/${l.slug}`}
                  className="flex min-h-11 flex-col gap-0.5 rounded-card-sm border border-line p-3 text-ink-900 no-underline hover:border-teal-700"
                >
                  <b className="font-semibold">{name(l)}</b>
                  <span className="text-caption text-ink-600">{countText(locale, l.listings)}</span>
                </Link>
              ))}
            </div>
          </section>
        )}

        <section className="mx-auto max-w-[1200px] px-4 pb-10 pt-2 sm:px-6">
          <div className="grid grid-cols-1 gap-6 border-t border-line pt-7 md:grid-cols-3">
            {(
              [
                [
                  "value.realtime",
                  <>
                    <circle key="c" cx="12" cy="12" r="8" />
                    <path key="p" d="M12 8v4l3 2" />
                  </>,
                ],
                [
                  "value.verified",
                  <>
                    <path key="a" d="M12 3 4 6v6c0 4.5 3.4 8.2 8 9 4.6-.8 8-4.5 8-9V6z" />
                    <path key="b" d="m8.5 12 2.5 2.5 4.5-5" />
                  </>,
                ],
                [
                  "value.noBrokerage",
                  <>
                    <rect key="r" x="3" y="6" width="18" height="12" rx="2" />
                    <circle key="c" cx="12" cy="12" r="2.5" />
                  </>,
                ],
              ] as const
            ).map(([key, icon]) => (
              <div key={key} className="flex gap-3">
                <span className="flex size-9 flex-none items-center justify-center rounded-control bg-teal-50">
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    aria-hidden="true"
                    fill="none"
                    stroke="#0F5C55"
                    strokeWidth="2"
                  >
                    {icon}
                  </svg>
                </span>
                <div>
                  <b className="font-semibold">{t(locale, `${key}.title`)}</b>
                  <div className="mt-0.5 text-[13px] text-ink-600">{t(locale, `${key}.body`)}</div>
                </div>
              </div>
            ))}
          </div>
        </section>
      </main>
      <SiteFooter locale={locale} />
      <BottomNav locale={locale} active="home" city={slug} />
    </>
  );
}
