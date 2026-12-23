import { listLocalities, problemCode, searchListings, type ListingCard } from "@nivasgo/api-client";
import { errorMessage, t, type Locale } from "@nivasgo/i18n";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { CompactSearch } from "@/components/CompactSearch";
import { DistanceFrom } from "@/components/DistanceFrom";
import { FilterChips } from "@/components/FilterChips";
import { FiltersButton } from "@/components/Filters";
import { Icon } from "@/components/icons";
import { ActiveFilters } from "@/components/ActiveFilters";
import { ResultRow } from "@/components/ListingCards";
import { PhoneCollapse } from "@/components/PhoneCollapse";
import { MapView, type MapCircle, type MapPin } from "@/components/MapView";
import { ScrollFade } from "@/components/ScrollFade";
import { SortSelect } from "@/components/SortSelect";
import { publicClient } from "@/lib/api";
import { activeFilterCount, searchHref, type SearchQuery } from "@/lib/search";
import { savedPlaces } from "@/lib/saved-places";
import { savedIds } from "@/lib/shortlist";

export type Crumb = { href?: string; label: string };

/**
 * Search results page body (docs/design/screens/web/Search.dc.html): breadcrumb, title + counts,
 * filters, sort, list or map, cursor pages. Used by /search and the SEO pages under /pg.
 * `strict` turns unknown city/locality into a 404 (SEO pages) instead of an inline message.
 */
export async function SearchResults({
  locale,
  query,
  near,
  view,
  title,
  crumbs,
  strict = false,
  after,
}: {
  locale: Locale;
  query: SearchQuery;
  near?: string;
  view?: "map";
  title: (anchorName: string | null) => string;
  crumbs: Crumb[];
  strict?: boolean;
  after?: (items: ListingCard[]) => ReactNode;
}) {
  const client = publicClient();
  const [{ data, error }, saved, places] = await Promise.all([
    searchListings({ client, query: view === "map" ? { ...query, limit: 100 } : query }),
    savedIds(),
    savedPlaces(),
  ]);
  const code = data ? null : problemCode(error);
  if (strict && (code === "city_not_found" || code === "locality_not_found")) notFound();

  const anchorName = data?.anchor
    ? locale === "te" && data.anchor.name_te
      ? data.anchor.name_te
      : data.anchor.name
    : (near ?? null);
  const heading = title(anchorName);
  const summary = data
    ? data.total_listings === 1
      ? t(locale, "search.summaryOne", { beds: data.total_available_beds })
      : t(locale, "search.summary", {
          listings: data.total_listings,
          beds: data.total_available_beds,
        })
    : "";

  const fromName = data?.distance_from
    ? locale === "te" && data.distance_from.name_te
      ? data.distance_from.name_te
      : data.distance_from.name
    : null;
  // Every card's distance is measured from one place: the "Distance from" place when chosen, else the place
  // searched for ("Hitech City"). The API measures card.distance_m from it, using the fuzzed public location.
  const cardFrom = fromName ?? (data?.anchor && data.anchor.kind !== "near" ? anchorName : null);
  const mapHref = searchHref({
    ...query,
    cursor: undefined,
    near,
    view: view === "map" ? undefined : "map",
  });

  return (
    <div className="flex flex-col">
      <div className="border-b border-line bg-surface">
        <div className="page flex flex-col gap-3 py-1.5 md:py-3">
          <PhoneCollapse
            label={
              activeFilterCount(query)
                ? t(locale, "filters.count", { count: activeFilterCount(query) })
                : t(locale, "filters.title")
            }
          >
            <CompactSearch query={query} locale={locale} placeName={anchorName} />
            <div className="flex flex-wrap items-center gap-2">
              <div className="min-w-0 basis-full md:basis-0 md:flex-1">
                <FilterChips query={query} locale={locale} near={near} view={view} />
              </div>
              <FiltersButton
                query={query}
                locale={locale}
                near={near}
                activeCount={activeFilterCount(query)}
                label={t(locale, "chip.more")}
              />
              <Link
                href={mapHref}
                className="hidden h-11 shrink-0 items-center gap-1.5 rounded-chip border border-line-input bg-surface px-4 font-semibold text-ink no-underline hover:bg-surface-subtle sm:flex"
              >
                <Icon name="pin" size={16} />
                {view === "map" ? t(locale, "search.showList") : t(locale, "search.showMap")}
              </Link>
            </div>
          </PhoneCollapse>
        </div>
      </div>
      <div className="page flex flex-col gap-2 pb-12 pt-2 md:gap-4 md:pt-5">
        <nav
          aria-label={t(locale, "breadcrumb")}
          className="hidden text-small text-ink-muted md:block"
        >
          <ol className="flex flex-wrap items-center gap-x-1 [&_a]:inline-flex [&_a]:min-h-11 [&_a]:min-w-11 [&_a]:items-center [&_a]:justify-center">
            {crumbs.map((c, i) => (
              <li key={i} className="flex items-center gap-1">
                {i > 0 && <span aria-hidden="true">›</span>}
                {c.href ? (
                  <Link href={c.href} className="text-ink-muted">
                    {c.label}
                  </Link>
                ) : (
                  <span aria-current="page">{c.label}</span>
                )}
              </li>
            ))}
          </ol>
        </nav>
        <div className="flex min-w-0 flex-1 flex-col gap-2 md:gap-3">
          <div className="flex flex-wrap items-end justify-between gap-2 md:gap-3">
            <div className="flex flex-col max-sm:flex-row max-sm:flex-wrap max-sm:items-baseline max-sm:gap-x-2 md:gap-1">
              <h1 className="type-h3 sm:type-h2 md:type-h1">{heading}</h1>
              {summary && (
                <p className="text-small text-ink-muted sm:text-body">
                  {/* Wraps only between phrases: "73 beds available" never splits. */}
                  {summary
                    .split(" · ")
                    .map((part) => part.replace(/ /g, "\u00a0"))
                    .join("\u00a0· ")}
                </p>
              )}
            </div>
            <ScrollFade
              phoneOnly
              className="flex items-center gap-2 max-sm:w-full max-sm:flex-nowrap max-sm:[&>*]:shrink-0 sm:flex-wrap"
            >
              <DistanceFrom
                query={query}
                locale={locale}
                near={near}
                fromName={fromName}
                saved={places}
              />
              <SortSelect query={query} locale={locale} near={near} view={view} />
              <Link
                href={mapHref}
                title={view === "map" ? t(locale, "search.showList") : t(locale, "search.showMap")}
                className="flex size-11 shrink-0 items-center justify-center rounded-chip border border-line-input bg-surface font-semibold text-ink no-underline sm:hidden"
              >
                {/* Phones: the pin alone keeps Distance from and Sort on one row; its name is read out and shown on hover. */}
                <Icon name="pin" size={16} />
                <span className="sr-only">
                  {view === "map" ? t(locale, "search.showList") : t(locale, "search.showMap")}
                </span>
              </Link>
            </ScrollFade>
          </div>

          <ActiveFilters query={query} locale={locale} near={near} placeName={anchorName} />

          {!data ? (
            <div role="alert" className="rounded-card border border-line bg-surface p-6">
              <p className="font-semibold">{errorMessage(locale, code ?? "generic")}</p>
              <p className="mt-1 text-ink-muted">{t(locale, "search.error")}</p>
              <Link
                href={searchHref({ ...query, cursor: undefined, near })}
                className="mt-3 inline-flex min-h-11 items-center font-semibold"
              >
                {t(locale, "retry")}
              </Link>
            </div>
          ) : data.items.length === 0 ? (
            <div className="rounded-card border border-line bg-surface p-6">
              <p className="font-semibold">{t(locale, "search.empty.title")}</p>
              <p className="mt-1 text-ink-muted">{t(locale, "search.empty.body")}</p>
            </div>
          ) : view === "map" ? (
            <ResultsMap locale={locale} items={data.items} query={query} />
          ) : (
            <>
              <ul className="flex flex-col gap-3 md:gap-4">
                {data.items.map((card) => (
                  <li key={card.id}>
                    <ResultRow
                      card={card}
                      locale={locale}
                      saved={saved.has(card.id)}
                      fromName={cardFrom}
                    />
                  </li>
                ))}
              </ul>
              {(query.cursor || data.next_cursor) && (
                <nav
                  aria-label={t(locale, "search.pages")}
                  className="flex justify-center gap-2 pt-2"
                >
                  {query.cursor && (
                    <Link
                      href={searchHref({ ...query, cursor: undefined, near })}
                      className="flex h-11 items-center rounded-chip border border-line-input bg-surface px-4 text-ink no-underline"
                    >
                      ‹ {t(locale, "search.firstPage")}
                    </Link>
                  )}
                  {data.next_cursor && (
                    <Link
                      href={searchHref({ ...query, near }, { cursor: data.next_cursor })}
                      className="flex h-11 items-center rounded-chip bg-ink px-4 font-semibold text-surface no-underline hover:text-surface hover:bg-ink-hover"
                    >
                      {t(locale, "search.next")} ›
                    </Link>
                  )}
                </nav>
              )}
              {after?.(data.items)}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/** Results grouped by locality: one pin per locality centre (never a property's point). */
async function ResultsMap({
  locale,
  items,
  query,
}: {
  locale: Locale;
  items: ListingCard[];
  query: SearchQuery;
}) {
  const { data: localities } = await listLocalities({
    client: publicClient(3600),
    path: { city: query.city },
  });
  const centre = new Map((localities ?? []).map((l) => [l.slug, l]));
  const counts = new Map<string, number>();
  for (const i of items) counts.set(i.locality_slug, (counts.get(i.locality_slug) ?? 0) + 1);
  const pins: MapPin[] = [];
  for (const [slug, count] of counts) {
    const l = centre.get(slug);
    if (!l) continue;
    const place = locale === "te" && l.name_te ? l.name_te : l.name;
    pins.push({
      lat: l.lat,
      lng: l.lng,
      label: t(locale, "map.pgsIn", { count, place }),
      href: searchHref({
        ...query,
        locality: slug,
        landmark: undefined,
        lat: undefined,
        lng: undefined,
        cursor: undefined,
      }),
    });
  }
  const anchor = query.locality ? centre.get(query.locality) : undefined;
  const circles: MapCircle[] = anchor
    ? [{ lat: anchor.lat, lng: anchor.lng, radiusM: (query.radius_km ?? 4) * 1000 }]
    : [];
  return (
    <div className="flex flex-col gap-3">
      <MapView
        pins={pins}
        circles={circles}
        label={t(locale, "map.title")}
        fallbackNote={t(locale, "map.localitiesOnly")}
        failedNote={t(locale, "map.unavailable")}
        height={420}
      />
      <p className="text-small text-ink-muted">{t(locale, "map.approximate")}</p>
      <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {pins.map((p) => (
          <li key={p.label}>
            <Link
              href={p.href ?? "#"}
              className="flex min-h-11 items-center rounded-control border border-line bg-surface px-3 text-ink no-underline"
            >
              {p.label}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
