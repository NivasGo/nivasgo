import {
  listCities,
  listLocalities,
  listShortcuts,
  searchListings,
  type ListingCard,
  type LocalitySummary,
} from "@nivasgo/api-client";
import { formatPaise, t, type Locale, type MessageKey } from "@nivasgo/i18n";
import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { AreaTabs } from "@/components/AreaTabs";
import { BottomNav } from "@/components/BottomNav";
import { HomeSearch, type PopularLink } from "@/components/HomeSearch";
import { Icon, type IconName } from "@/components/icons";
import { PlaceCard } from "@/components/ListingCards";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import { publicClient } from "@/lib/api";
import { ALL_PLACES_PATH, KIND_PATH, type Kind } from "@/lib/kinds";
import { getLocale } from "@/lib/locale";
import { savedIds } from "@/lib/shortlist";
import { DEFAULT_CITY, getCity, siteUrl } from "@/lib/site";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return {
    title: { absolute: t(locale, "seo.siteTitle") },
    description: t(locale, "home.band.lead"),
    alternates: { canonical: `${siteUrl()}/` },
  };
}

// Photos: docs/design/photos through app/photos.py (apps/api/scripts/site_photos.py). No people.
const KIND_TILES: { kind: Kind; photo: string }[] = [
  { kind: "pg", photo: "room-green-two-beds" },
  { kind: "hostel", photo: "room-bunks-window" },
  { kind: "coliving", photo: "desk-laptop" },
  { kind: "student_housing", photo: "room-desk-bright" },
];
const TRUST: { icon: IconName; title: MessageKey; text: MessageKey }[] = [
  { icon: "shield", title: "trust.verified.title", text: "trust.verified.text" },
  { icon: "refresh", title: "trust.real.title", text: "trust.real.text" },
  { icon: "eye", title: "trust.visit.title", text: "trust.visit.text" },
  { icon: "tag-off", title: "trust.broker.title", text: "trust.broker.text" },
];
const AREA_TABS = 5;
const CARDS_PER_AREA = 4;

const areaName = (locale: Locale, a: { name: string; name_te?: string | null }) =>
  locale === "te" && a.name_te ? a.name_te : a.name;

/**
 * Home (section 2 of _handoff/home-and-footer-pages.md): a full-bleed photo band, the search card across its
 * bottom edge, a trust strip, places confirmed in the last 24 hours by area, shortcuts to colleges and offices
 * next to the kinds of place, popular areas, the property-owners band. Page background surface-subtle with
 * white sections. Every number comes from live data; a section with nothing to show is left out.
 */
export default async function HomePage() {
  const locale = await getLocale();
  const client = publicClient();
  const { data: cities } = await listCities({ client });
  const wanted = await getCity();
  const city =
    cities?.find((c) => c.slug === wanted) ?? cities?.find((c) => c.slug === DEFAULT_CITY);
  const slug = city?.slug ?? DEFAULT_CITY;
  const cityLabel = city ? (locale === "te" ? city.name_te : city.name) : "Hyderabad";
  const [{ data: localities }, { data: shortcuts }, saved] = await Promise.all([
    listLocalities({ client, path: { city: slug } }),
    listShortcuts({ client, path: { city: slug } }),
    savedIds(),
  ]);
  const withPlaces = [...(localities ?? [])]
    .filter((l) => l.listings > 0)
    .sort((a, b) => b.listings - a.listings || b.available_beds - a.available_beds);

  // "Available now near you": the busiest areas that have beds confirmed in the last 24 hours.
  const candidates = withPlaces.slice(0, AREA_TABS + 3);
  const panels = await Promise.all(
    candidates.map(async (area) => ({
      area,
      items:
        (
          await searchListings({
            client,
            query: {
              city: slug,
              locality: area.slug,
              confirmed_within_hours: 24,
              sort: "updated",
              limit: CARDS_PER_AREA,
            },
          })
        ).data?.items ?? [],
    })),
  );
  const areas = panels.filter((p) => p.items.length > 0).slice(0, AREA_TABS);

  // "Popular:" quick links: the four busiest areas, then the first two college/office shortcuts.
  const popular: PopularLink[] = [
    ...withPlaces.slice(0, 4).map((l) => ({
      label: areaName(locale, l),
      href: `/search?city=${slug}&locality=${l.slug}`,
    })),
    ...(shortcuts ?? [])
      .filter((s) => s.nearby.length > 0)
      .slice(0, 2)
      .map((s) => ({
        label: t(locale, "home.search.near", { place: areaName(locale, s) }),
        href: shortcutHref(slug, s),
      })),
  ];

  return (
    <>
      <SiteHeader locale={locale} city={slug} />
      <main id="main" className="flex flex-col bg-surface-subtle pb-24 md:pb-0">
        {/* Photo band, full bleed */}
        {/* Phones: the band grows with its text and keeps 3rem below it, so the search card (which overlaps
            the band by 1rem) never crowds the text, in Telugu or at a larger text size either. */}
        <section
          className="relative pb-8 md:h-[clamp(18rem,30vw,25rem)] md:min-h-0 md:pb-0"
          aria-labelledby="home-h"
          data-hero
        >
          <Image
            src="/site/room-two-beds-rug.webp"
            alt=""
            fill
            priority
            unoptimized
            sizes="100vw"
            className="object-cover object-[center_60%]"
          />
          <div className="absolute inset-0 bg-[linear-gradient(90deg,var(--color-band-strong)_0%,var(--color-band-mid)_45%,var(--color-band-soft)_75%)]" />
          {/* Phones: the text runs the full width, over the bright part of the photo too. */}
          <div className="absolute inset-0 bg-band-mid md:hidden" />
          <div className="page relative flex flex-col gap-1 pt-3 text-surface md:gap-3 md:pt-12">
            <p className="flex items-center gap-2 text-small font-semibold text-accent-on-photo">
              <Icon name="shield" size={16} />
              {t(locale, "home.band.verified")}
            </p>
            <h1 id="home-h" className="type-band max-w-[22ch] md:max-w-none">
              {t(locale, "home.band.title")}
            </h1>
            <p className="max-w-[36rem] text-small md:text-lead">{t(locale, "home.band.lead")}</p>
          </div>
        </section>

        {/* Search card across the band's bottom edge */}
        <div className="page relative z-10 -mt-4 md:-mt-12 lg:-mt-[6.5rem]" data-home-search>
          <HomeSearch
            city={slug}
            cities={(cities ?? [])
              // Only cities with places to show (Srini, 2026-12-24): never a tab that opens zero places.
              .filter((c) => c.listings > 0 || c.slug === slug)
              .map((c) => ({ slug: c.slug, name: c.name, name_te: c.name_te }))}
            locale={locale}
            popular={popular}
          />
        </div>

        {/* Trust strip */}
        <section className="page pt-6 md:pt-8" aria-label={t(locale, "trust.label")} data-trust>
          <ul className="grid grid-cols-2 gap-4 md:grid-cols-4 md:gap-6">
            {TRUST.map((x) => (
              <li key={x.title} className="flex items-start gap-3">
                <span className="flex size-11 shrink-0 items-center justify-center rounded-control bg-accent-tint text-accent">
                  <Icon name={x.icon} size={22} />
                </span>
                <span className="flex flex-col">
                  <b className="font-semibold">{t(locale, x.title)}</b>
                  <span className="text-small text-ink-muted">{t(locale, x.text)}</span>
                </span>
              </li>
            ))}
          </ul>
        </section>

        {/* Available now near you (white section; left out when nothing was confirmed in 24 hours) */}
        {areas.length > 0 && (
          <section className="mt-section bg-surface py-section" aria-labelledby="near-h">
            <div className="page flex flex-col gap-6">
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div className="flex flex-col gap-1">
                  <h2 id="near-h" className="type-h2">
                    {t(locale, "home.nearYou.title")}
                  </h2>
                  <p className="text-ink-muted">{t(locale, "home.nearYou.sub")}</p>
                </div>
                <Link
                  href={`/${ALL_PLACES_PATH}/${slug}`}
                  className="flex h-11 items-center rounded-chip border border-line-input px-5 font-semibold text-ink no-underline hover:bg-surface-subtle"
                >
                  {t(locale, "home.seeAllPlaces")}
                </Link>
              </div>
              <AreaTabs
                label={t(locale, "home.nearYou.areas")}
                tabs={areas.map(({ area, items }) => ({
                  id: area.slug,
                  label: areaName(locale, area),
                  panel: <Cards items={items} locale={locale} saved={saved} />,
                }))}
              />
            </div>
          </section>
        )}

        {/* Near your college or office · Find the kind of place */}
        <section className="page grid gap-section py-section lg:grid-cols-2 lg:grid-rows-[auto_1fr] lg:gap-x-12 lg:gap-y-5">
          {(shortcuts?.length ?? 0) > 0 && (
            <div
              className="flex flex-col gap-5 lg:row-span-2 lg:grid lg:grid-rows-subgrid"
              aria-labelledby="near-office-h"
            >
              <h2 id="near-office-h" className="type-h2">
                {t(locale, "home.shortcuts.title")}
              </h2>
              <ul className="grid content-start gap-3 sm:grid-cols-2">
                {shortcuts!.map((s) => (
                  <li key={s.name}>
                    <Link
                      href={shortcutHref(slug, s)}
                      className="flex h-full items-start gap-3 rounded-card border border-line bg-surface p-4 text-ink no-underline hover:border-line-input hover:text-ink"
                    >
                      <span className="flex size-11 shrink-0 items-center justify-center rounded-control bg-surface-subtle">
                        <Icon name={s.icon} size={22} />
                      </span>
                      <span className="flex min-w-0 flex-col">
                        <span className="font-semibold">{areaName(locale, s)}</span>
                        <span className="text-small text-ink-muted">
                          {s.nearby.length
                            ? s.nearby.map((a) => areaName(locale, a)).join(", ")
                            : t(locale, `home.shortcuts.${s.icon}`)}
                        </span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div
            className="flex flex-col gap-5 lg:row-span-2 lg:grid lg:grid-rows-subgrid"
            aria-labelledby="kinds-h"
          >
            <h2 id="kinds-h" className="type-h2">
              {t(locale, "home.kinds.title")}
            </h2>
            <ul className="grid gap-3">
              {KIND_TILES.map((tile) => (
                <li key={tile.kind}>
                  <Link
                    href={`/${KIND_PATH[tile.kind]}/${slug}`}
                    className="flex items-center gap-4 rounded-card border border-line bg-surface p-2 pr-4 text-ink no-underline hover:border-line-input hover:text-ink"
                  >
                    <span className="relative size-[5.25rem] shrink-0 overflow-hidden rounded-control">
                      <Image
                        src={`/site/${tile.photo}.webp`}
                        alt=""
                        fill
                        unoptimized
                        sizes="84px"
                        className="object-cover"
                      />
                    </span>
                    <span className="flex flex-col">
                      <span className="type-h3">{t(locale, `kinds.${tile.kind}`)}</span>
                      <span className="text-small text-ink-muted">
                        {t(locale, `home.tile.${tile.kind}`)}
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* Popular areas in <city> */}
        {withPlaces.length > 0 && (
          <section className="page flex flex-col gap-5 pb-section" aria-labelledby="areas-h">
            <h2 id="areas-h" className="type-h2">
              {t(locale, "home.areas.title", { city: cityLabel })}
            </h2>
            <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {withPlaces.slice(0, 4).map((a) => (
                <li key={a.slug}>
                  <AreaCard area={a} city={slug} locale={locale} />
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* Property owners */}
        <section className="page pb-section" aria-labelledby="owners-h">
          <div className="grid overflow-hidden rounded-panel bg-ink text-surface md:grid-cols-2">
            <div className="flex flex-col gap-4 px-6 py-10 md:px-12 md:py-14">
              <span className="text-label text-accent-on-ink">
                {t(locale, "home.owners.label")}
              </span>
              <h2 id="owners-h" className="type-h2">
                {t(locale, "home.owners.title")}
              </h2>
              <p className="text-on-ink-muted">{t(locale, "home.owners.text")}</p>
              <div className="mt-2 flex flex-wrap gap-3">
                <Link
                  href="/list-your-pg"
                  className="flex h-12 items-center rounded-chip bg-surface px-6 font-semibold text-ink no-underline hover:bg-surface-subtle hover:text-ink"
                >
                  {t(locale, "listYourPg")}
                </Link>
                <Link
                  href="/owners"
                  className="flex h-12 items-center rounded-chip border border-on-ink-border px-6 font-semibold text-surface no-underline hover:bg-on-ink-line hover:text-surface"
                >
                  {t(locale, "home.owners.how")}
                </Link>
              </div>
            </div>
            <div className="relative min-h-[15rem]">
              <Image
                src="/site/building-balconies.webp"
                alt=""
                fill
                unoptimized
                sizes="(min-width: 768px) 50vw, 100vw"
                className="object-cover"
              />
            </div>
          </div>
        </section>
      </main>
      <SiteFooter locale={locale} city={slug} />
      <BottomNav locale={locale} active="home" city={slug} />
    </>
  );
}

function shortcutHref(
  city: string,
  s: { locality_slug?: string | null; landmark_slug?: string | null },
): string {
  return s.landmark_slug
    ? `/search?city=${city}&landmark=${s.landmark_slug}`
    : `/search?city=${city}&locality=${s.locality_slug}`;
}

/** Four cards per row on wide screens (1920 included), two on tablets, one on phones. */
function Cards({
  items,
  locale,
  saved,
}: {
  items: ListingCard[];
  locale: Locale;
  saved: Set<string>;
}) {
  return (
    <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-4">
      {items.map((card) => (
        <PlaceCard key={card.id} card={card} locale={locale} saved={saved.has(card.id)} />
      ))}
    </div>
  );
}

function AreaCard({ area, city, locale }: { area: LocalitySummary; city: string; locale: Locale }) {
  const blurb = locale === "te" && area.blurb_te ? area.blurb_te : area.blurb;
  return (
    <Link
      href={`/search?city=${city}&locality=${area.slug}`}
      className="flex h-full flex-col gap-1 rounded-card border border-line bg-surface p-5 text-ink no-underline hover:border-line-input hover:text-ink"
    >
      <span className="type-h3">{areaName(locale, area)}</span>
      {blurb && <span className="text-small text-ink-muted">{blurb}</span>}
      <span className="mt-auto pt-3 text-small">
        <b className="font-semibold">
          {area.listings === 1
            ? t(locale, "home.pgCountOne")
            : t(locale, "home.pgCount", { count: area.listings })}
        </b>
        {area.rent_from_paise != null && (
          <span className="text-ink-muted">
            {" · "}
            {t(locale, "home.areas.from", { price: formatPaise(area.rent_from_paise) })}
          </span>
        )}
      </span>
    </Link>
  );
}
