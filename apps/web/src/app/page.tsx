import { listCities, listLocalities, searchListings } from "@nivasgo/api-client";
import { t, type MessageKey } from "@nivasgo/i18n";
import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { BottomNav } from "@/components/BottomNav";
import { HeroSearch } from "@/components/HeroSearch";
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
    description: t(locale, "home.hero.lead"),
    alternates: { canonical: `${siteUrl()}/` },
  };
}

// Photos: docs/design/photos through app/photos.py (apps/api/scripts/site_photos.py). No people.
const TILES: { kind: Kind; photo: string }[] = [
  { kind: "pg", photo: "room-green-two-beds" },
  { kind: "hostel", photo: "room-bunks-window" },
  { kind: "coliving", photo: "desk-laptop" },
  { kind: "student_housing", photo: "room-desk-bright" },
];
const STEPS: { title: MessageKey; text: MessageKey }[] = [
  { title: "home.how.s1.title", text: "home.how.s1.text" },
  { title: "home.how.s2.title", text: "home.how.s2.text" },
  { title: "home.how.s3.title", text: "home.how.s3.text" },
];

/**
 * Home: hero with type chips and search, the kinds of place, three places available now near the
 * busiest area, how it works, the property-owners band. Nothing empty is ever shown: a section without
 * listings is left out.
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
  const [{ data: localities }, saved] = await Promise.all([
    listLocalities({ client, path: { city: slug } }),
    savedIds(),
  ]);
  // "Available now near <area>": the area with the most beds available; the city when it has too few.
  const area = [...(localities ?? [])]
    .filter((l) => l.available_beds > 0)
    .sort((a, b) => b.available_beds - a.available_beds)[0];
  const near = area
    ? (await searchListings({ client, query: { city: slug, locality: area.slug, limit: 3 } })).data
    : undefined;
  const useArea = !!area && (near?.items.length ?? 0) >= 3;
  const places = useArea
    ? near
    : (await searchListings({ client, query: { city: slug, limit: 3 } })).data;
  const areaLabel =
    useArea && area ? (locale === "te" && area.name_te ? area.name_te : area.name) : cityLabel;
  const items = places?.items ?? [];

  return (
    <>
      <SiteHeader locale={locale} city={slug} />
      <main id="main" className="flex flex-col gap-section pb-24 md:pb-section">
        {/* Hero */}
        <section className="page pt-2">
          <div
            data-hero
            className="relative flex flex-col justify-end overflow-hidden rounded-hero md:min-h-hero"
          >
            <Image
              src="/site/room-two-beds-rug.webp"
              alt=""
              fill
              priority
              unoptimized
              sizes="(min-width: 1280px) 1168px, 100vw"
              className="object-cover"
            />
            <div className="absolute inset-0 bg-linear-to-b from-overlay-mid to-overlay-strong md:bg-[linear-gradient(90deg,var(--color-overlay-strong)_0%,var(--color-overlay-mid)_38%,var(--color-overlay-soft)_64%,transparent_80%)]" />
            <div className="absolute inset-x-0 bottom-0 h-1/2 bg-linear-to-t from-scrim to-transparent" />
            <div className="relative flex flex-col gap-6 p-4 pt-24 md:gap-8 md:px-12 md:pb-10 md:pt-12">
              <div className="flex max-w-[40rem] flex-col gap-4 text-surface">
                <h1 className="type-display">
                  {t(locale, "home.hero.line1")}
                  <br />
                  {t(locale, "home.hero.line2")}
                </h1>
                <p className="max-w-[33.75rem] text-lead text-surface">
                  {t(locale, "home.hero.lead")}
                </p>
              </div>
              <HeroSearch city={slug} locale={locale} />
            </div>
          </div>
        </section>

        {/* The kinds of place */}
        <section className="page flex flex-col gap-6" aria-labelledby="kinds-h">
          <div className="flex flex-col gap-1">
            <h2 id="kinds-h" className="type-h2">
              {t(locale, "home.kinds.title")}
            </h2>
            <p className="text-ink-muted">{t(locale, "home.kinds.sub")}</p>
          </div>
          <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {TILES.map((tile) => (
              <li key={tile.kind}>
                <Link
                  href={`/${KIND_PATH[tile.kind]}/${slug}`}
                  className="group relative flex h-[12.5rem] flex-col justify-end overflow-hidden rounded-photo p-5 text-surface no-underline hover:text-surface"
                >
                  <Image
                    src={`/site/${tile.photo}.webp`}
                    alt=""
                    fill
                    unoptimized
                    sizes="(min-width: 1024px) 25vw, (min-width: 640px) 50vw, 100vw"
                    className="object-cover transition-transform duration-300 group-hover:scale-105"
                  />
                  <span className="absolute inset-0 bg-linear-to-t from-overlay-strong via-overlay-soft to-transparent" />
                  <span className="relative type-h3">{t(locale, `kinds.${tile.kind}`)}</span>
                  <span className="relative text-small">{t(locale, `home.tile.${tile.kind}`)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>

        {/* Available now near <area> (left out when there is nothing to show) */}
        {items.length > 0 && (
          <section className="page flex flex-col gap-6" aria-labelledby="near-h">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div className="flex flex-col gap-1">
                <h2 id="near-h" className="type-h2">
                  {t(locale, "home.availableNear", { area: areaLabel })}
                </h2>
                <p className="text-ink-muted">{t(locale, "home.availableSub")}</p>
              </div>
              <Link
                href={`/${ALL_PLACES_PATH}/${slug}`}
                className="flex h-11 items-center rounded-chip border border-line-input px-5 font-semibold text-ink no-underline hover:bg-surface-subtle"
              >
                {t(locale, "home.seeAllPlaces")}
              </Link>
            </div>
            <div className="grid grid-cards-fit gap-x-6 gap-y-10">
              {items.map((card) => (
                <PlaceCard key={card.id} card={card} locale={locale} saved={saved.has(card.id)} />
              ))}
            </div>
          </section>
        )}

        {/* How it works */}
        <section className="page" aria-labelledby="how-h">
          <div className="rounded-panel bg-surface-subtle px-6 py-10 md:px-10 md:py-12">
            <h2 id="how-h" className="sr-only">
              {t(locale, "home.how.title")}
            </h2>
            <ol className="grid gap-8 md:grid-cols-3 md:gap-10">
              {STEPS.map((s, i) => (
                <li key={s.title} className="flex flex-col gap-2">
                  <span className="text-label tabular-nums text-accent-text">
                    {String(i + 1).padStart(2, "0")}
                  </span>
                  <h3 className="type-h3">{t(locale, s.title)}</h3>
                  <p className="text-ink-muted">{t(locale, s.text)}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* Property owners */}
        <section className="page" aria-labelledby="owners-h">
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
                  href="/help#owners"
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
