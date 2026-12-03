import { getListing, listingReviews, problemCode, type ListingDetail } from "@nivasgo/api-client";
import {
  bedsAvailableText,
  formatClock,
  formatDayMonth,
  formatDistance,
  formatPaise,
  freshnessText,
  listText,
  t,
  type Locale,
  type MessageKey,
} from "@nivasgo/i18n";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";
import { Gallery } from "@/components/Gallery";
import { VerifiedBadge, typeWho } from "@/components/ListingCards";
import { MapView } from "@/components/MapView";
import { JsonLd, PublicShell } from "@/components/PublicShell";
import { RentCard } from "@/components/RentCard";
import { RatingLine, ReviewItem, ReviewSummaryBlock, replyTimeText } from "@/components/Reviews";
import { ShareButton } from "@/components/ShareButton";
import { ShortlistButton } from "@/components/ShortlistButton";
import { amenityLabel } from "@/components/listing-text";
import { roomTypeText } from "@/components/room-text";
import { publicClient } from "@/lib/api";
import { getLocale } from "@/lib/locale";
import { savedIds } from "@/lib/shortlist";
import { siteUrl } from "@/lib/site";

type P = { params: Promise<{ slug: string }> };
const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
const MEALS = ["breakfast", "lunch", "dinner"] as const;

const load = cache(async (slug: string): Promise<ListingDetail> => {
  if (!/^[a-z0-9-]{3,120}$/.test(slug)) notFound();
  const { data, error } = await getListing({ client: publicClient(), path: { slug } });
  if (!data) {
    if (problemCode(error) === "listing_not_found") notFound();
    throw new Error("listing unavailable");
  }
  return data;
});

const name = (locale: Locale, x: { locality: string; locality_te?: string | null }) =>
  locale === "te" && x.locality_te ? x.locality_te : x.locality;

export async function generateMetadata({ params }: P): Promise<Metadata> {
  const { slug } = await params;
  const locale = await getLocale();
  const l = await load(slug);
  const city = locale === "te" ? l.city_te : l.city;
  const title = `${l.name}, ${name(locale, l)}`;
  return {
    title,
    description:
      l.rent_from_paise != null
        ? t(locale, "seo.listingDescription", {
            name: l.name,
            locality: name(locale, l),
            city,
            beds: bedsAvailableText(locale, l.available_beds),
            price: formatPaise(l.rent_from_paise),
          })
        : undefined,
    alternates: { canonical: `${siteUrl()}/listing/${l.slug}` },
    robots: l.fresh ? undefined : { index: false, follow: true },
    openGraph: { title, images: l.photos[0] ? [{ url: l.photos[0].url }] : undefined },
  };
}

function Section({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section
      id={id}
      aria-labelledby={`${id}-h`}
      className="flex scroll-mt-[calc(var(--spacing-header)+1rem)] flex-col gap-4"
    >
      <h2 id={`${id}-h`} className="type-h2">
        {title}
      </h2>
      {children}
    </section>
  );
}

// Listing (docs/design/screens/web/Listing.dc.html).
export default async function ListingPage({ params }: P) {
  const { slug } = await params;
  const locale = await getLocale();
  const l = await load(slug);
  const saved = (await savedIds()).has(l.id);
  const tr = (k: MessageKey, p?: Record<string, string | number>) => t(locale, k, p);
  const city = locale === "te" ? l.city_te : l.city;
  const locality = name(locale, l);
  const photoAlt = (label: string) =>
    tr("listing.photoAlt", { label: tr(`photo.label.${label}` as MessageKey), name: l.name });
  const deposits = new Set(l.rooms.map((r) => r.deposit_paise === r.rent_paise));
  const meals = l.meals.map((m) => tr(`meal.${m}`));
  const site = siteUrl();

  const facts: [string, string][] = [
    [tr("fact.for"), tr(`gender.${l.gender_policy}`)],
    [tr("fact.type"), tr(`kind.${l.kind}`)],
    [
      tr("fact.food"),
      l.food_included && meals.length ? listText(locale, meals) : tr("food.notProvided"),
    ],
    [
      tr("fact.deposit"),
      deposits.size === 1 && deposits.has(true) ? tr("deposit.oneMonth") : tr("deposit.varies"),
    ],
    [tr("fact.notice"), tr("days.n", { n: l.notice_days })],
    ...(l.gate_closes_at
      ? ([[tr("fact.gate"), formatClock(l.gate_closes_at)]] as [string, string][])
      : []),
    ...(l.operating_since
      ? ([[tr("fact.since"), String(l.operating_since)]] as [string, string][])
      : []),
  ];
  const rules = [
    ...(l.gate_closes_at ? [tr("rule.gate", { time: formatClock(l.gate_closes_at) })] : []),
    tr("rule.notice", { days: l.notice_days }),
    ...(l.visitors_until ? [tr("rule.visitors", { time: formatClock(l.visitors_until) })] : []),
    ...l.house_rules.map((r) => tr(`rule.${r}` as MessageKey)),
  ];
  const sections = [
    ["overview", tr("tab.overview")],
    ["rooms", tr("tab.rooms")],
    ...(l.food_included ? [["food", tr("tab.food")]] : []),
    ...(l.amenities.length ? [["amenities", tr("tab.amenities")]] : []),
    ["rules", tr("tab.rules")],
    ["verification", tr("tab.verification")],
    ["reviews", tr("tab.reviews")],
    ["location", tr("tab.location")],
  ] as [string, string][];
  const { data: reviews } = await listingReviews({
    client: publicClient(300),
    path: { slug: l.slug },
    query: { limit: 3 },
  });

  return (
    <PublicShell locale={locale} city={l.city_slug}>
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "Hostel",
          name: l.name,
          url: `${site}/listing/${l.slug}`,
          image: l.photos.slice(0, 5).map((p) => p.url),
          address: {
            "@type": "PostalAddress",
            addressLocality: `${l.locality}, ${l.city}`,
            addressRegion: l.state,
            addressCountry: "IN",
          },
          ...(l.rent_from_paise != null
            ? { priceRange: `${formatPaise(l.rent_from_paise)}+ per bed / month` }
            : {}),
          ...(l.reviews && l.reviews.count >= 3
            ? {
                aggregateRating: {
                  "@type": "AggregateRating",
                  ratingValue: l.reviews.average,
                  reviewCount: l.reviews.count,
                  bestRating: 5,
                  worstRating: 1,
                },
              }
            : {}),
          amenityFeature: l.amenities.map((a) => ({
            "@type": "LocationFeatureSpecification",
            name: amenityLabel("en", a),
            value: true,
          })),
        }}
      />
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "BreadcrumbList",
          itemListElement: [
            { "@type": "ListItem", position: 1, name: "Home", item: `${site}/` },
            {
              "@type": "ListItem",
              position: 2,
              name: `PG in ${l.city}`,
              item: `${site}/pg/${l.city_slug}`,
            },
            {
              "@type": "ListItem",
              position: 3,
              name: l.locality,
              item: `${site}/pg/${l.city_slug}/${l.locality_slug}`,
            },
            { "@type": "ListItem", position: 4, name: l.name, item: `${site}/listing/${l.slug}` },
          ],
        }}
      />
      <div className="mx-auto flex max-w-[75rem] flex-col gap-4 px-4 pb-12 pt-4 sm:px-6">
        <nav aria-label={tr("breadcrumb")} className="text-small text-ink-muted">
          <ol className="flex flex-wrap items-center gap-x-1 [&_a]:inline-flex [&_a]:min-h-11 [&_a]:min-w-11 [&_a]:items-center">
            <li>
              <Link href="/" className="text-ink-muted">
                {tr("nav.home")}
              </Link>
            </li>
            <li aria-hidden>›</li>
            <li>
              <Link href={`/places/${l.city_slug}`} className="text-ink-muted">
                {tr("breadcrumb.pgInCity", { city })}
              </Link>
            </li>
            <li aria-hidden>›</li>
            <li>
              <Link href={`/pg/${l.city_slug}/${l.locality_slug}`} className="text-ink-muted">
                {locality}
              </Link>
            </li>
            <li aria-hidden>›</li>
            <li aria-current="page">{l.name}</li>
          </ol>
        </nav>

        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex flex-col gap-1.5">
            <span className="text-label text-accent-text">{typeWho(locale, l)}</span>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="type-h1">{l.name}</h1>
              {l.verified && <VerifiedBadge locale={locale} />}
            </div>
            <span className="text-ink-muted">
              {l.reviews && (
                <>
                  <a href="#reviews" className="text-ink no-underline">
                    <RatingLine locale={locale} rating={l.reviews.rating} count={l.reviews.count} />
                  </a>{" "}
                  ·{" "}
                </>
              )}
              {locality}, {city}
            </span>
          </div>
          <div className="flex gap-2">
            <ShareButton
              label={tr("listing.share")}
              copiedLabel={tr("listing.linkCopied")}
              title={l.name}
            />
            <ShortlistButton
              propertyId={l.id}
              name={l.name}
              initial={saved}
              locale={locale}
              variant="button"
            />
          </div>
        </div>

        <Gallery
          photos={l.photos.map((p) => ({
            url: p.url,
            width: p.width,
            height: p.height,
            alt: photoAlt(p.label),
          }))}
          viewAllLabel={tr("listing.viewAllPhotos", { count: l.photos.length })}
          closeLabel={tr("listing.closePhotos")}
          dialogLabel={tr("listing.photos")}
          emptyLabel={tr("card.noPhoto")}
        />

        {!l.fresh && (
          <div role="status" className="rounded-card bg-warn-bg p-4 text-warn-text">
            <b>{tr("listing.stale.title")}</b>
            <p className="mt-1">{tr("listing.stale.body")}</p>
          </div>
        )}

        <nav
          aria-label={tr("listing.sections")}
          className="-mx-4 overflow-x-auto border-b border-line px-4 sm:mx-0 sm:px-0"
        >
          <ul className="flex gap-6 font-medium whitespace-nowrap">
            {sections.map(([id, label]) => (
              <li key={id}>
                <a
                  href={`#${id}`}
                  className="flex min-h-11 min-w-11 items-center justify-center text-ink-muted no-underline hover:text-ink"
                >
                  {label}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <div className="flex flex-col gap-8 lg:flex-row lg:items-start lg:gap-10">
          <div className="flex min-w-0 flex-1 flex-col gap-7">
            <section
              id="overview"
              aria-label={tr("tab.overview")}
              className="flex scroll-mt-[calc(var(--spacing-header)+1rem)] flex-col gap-4"
            >
              <dl className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3">
                {facts.map(([k, v]) => (
                  <div key={k}>
                    <dt className="text-small text-ink-muted">{k}</dt>
                    <dd className="mt-0.5 font-medium">{v}</dd>
                  </div>
                ))}
              </dl>
              {l.description && <p className="leading-relaxed text-ink">{l.description}</p>}
            </section>

            <Section id="rooms" title={tr("tab.rooms")}>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[32.5rem] border-collapse border border-line">
                  <thead>
                    <tr className="bg-surface-subtle text-left text-small text-ink-muted">
                      <th scope="col" className="p-3 font-semibold">
                        {tr("rooms.type")}
                      </th>
                      <th scope="col" className="p-3 font-semibold">
                        {tr("rooms.rent")}
                      </th>
                      <th scope="col" className="p-3 font-semibold">
                        {tr("rooms.deposit")}
                      </th>
                      <th scope="col" className="p-3 font-semibold">
                        {tr("rooms.availability")}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {l.rooms.map((r, i) => {
                      const full = r.available_beds === 0;
                      return (
                        <tr
                          key={i}
                          className={`border-t border-line ${full ? "text-ink-muted" : ""}`}
                        >
                          <td className="p-3">{roomTypeText(locale, r)}</td>
                          <td className={`p-3 ${full ? "" : "font-semibold"}`}>
                            {formatPaise(r.rent_paise)}
                          </td>
                          <td className="p-3">{formatPaise(r.deposit_paise)}</td>
                          <td className={`p-3 ${r.available_beds ? "text-available" : ""}`}>
                            {r.available_beds == null
                              ? tr("rooms.notConfirmed")
                              : r.available_beds > 0
                                ? bedsAvailableText(locale, r.available_beds)
                                : r.next_available_on
                                  ? tr("rooms.fullFrom", {
                                      date: formatDayMonth(r.next_available_on),
                                    })
                                  : tr("rooms.full")}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <span className="text-small text-ink-muted">
                {l.rent_includes.length > 0 &&
                  `${tr("rooms.includes", {
                    items: listText(
                      locale,
                      l.rent_includes.map((x) => tr(`include.${x}` as MessageKey)),
                    ),
                  })} `}
                {l.last_verified_at &&
                  tr("rooms.updated", { when: freshnessText(locale, l.last_verified_at) })}
              </span>
            </Section>

            {l.food_included && (
              <Section id="food" title={tr("tab.food")}>
                <p className="text-ink-muted">
                  {meals.length > 0 && tr("menu.meals", { meals: listText(locale, meals) })}{" "}
                  {l.veg_only && tr("menu.vegOnly")}
                </p>
                {l.food_menu && (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[32.5rem] border-collapse border border-line text-small">
                      <thead>
                        <tr className="bg-surface-subtle text-left text-ink-muted">
                          <th scope="col" className="px-3 py-2 font-semibold">
                            {tr("menu.day")}
                          </th>
                          {MEALS.filter((m) => l.meals.includes(m)).map((m) => (
                            <th key={m} scope="col" className="px-3 py-2 font-semibold">
                              {tr(`meal.${m}`)}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {DAYS.filter((d) => l.food_menu?.[d]).map((d) => (
                          <tr key={d} className="border-t border-line">
                            <th scope="row" className="px-3 py-2 text-left font-normal">
                              {tr(`day.${d}`)}
                            </th>
                            {MEALS.filter((m) => l.meals.includes(m)).map((m) => (
                              <td key={m} className="px-3 py-2">
                                {l.food_menu?.[d]?.[m] ?? "—"}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Section>
            )}

            {l.amenities.length > 0 && (
              <Section id="amenities" title={tr("tab.amenities")}>
                <ul className="grid grid-cols-2 gap-x-4 gap-y-2.5 sm:grid-cols-4">
                  {l.amenities.map((a) => (
                    <li key={a} className="flex items-center gap-2">
                      <span aria-hidden className="size-1.5 rounded-full bg-ink" />
                      {amenityLabel(locale, a)}
                    </li>
                  ))}
                </ul>
              </Section>
            )}

            <Section id="rules" title={tr("tab.rules")}>
              <ul className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
                {rules.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            </Section>

            <Section id="verification" title={tr("tab.verification")}>
              {l.verification.checks.length === 0 && !l.verification.cctv ? (
                <p className="text-ink-muted">{tr("verification.none")}</p>
              ) : (
                <ul className="rounded-card border border-line">
                  {l.verification.checks.map((c) => (
                    <li
                      key={c.kind}
                      className="flex flex-wrap justify-between gap-2 border-t border-line px-3.5 py-2.5 first:border-t-0"
                    >
                      <span>✓ {tr(`check.${c.kind}`)}</span>
                      <span className="text-small text-ink-muted">
                        {c.valid_until
                          ? tr("check.validTill", { date: formatDayMonth(c.valid_until) })
                          : tr("check.noExpiry")}
                      </span>
                    </li>
                  ))}
                  {l.verification.cctv && (
                    <li className="flex flex-wrap justify-between gap-2 border-t border-line px-3.5 py-2.5">
                      <span>
                        {l.verification.cctv.cameras_working === l.verification.cctv.cameras_total
                          ? "✓ "
                          : ""}
                        {tr("check.cctv", {
                          working: l.verification.cctv.cameras_working,
                          total: l.verification.cctv.cameras_total,
                        })}
                      </span>
                      <span className="text-small text-ink-muted">
                        {tr("check.checkedOn", {
                          date: formatDayMonth(l.verification.cctv.checked_at),
                        })}
                      </span>
                    </li>
                  )}
                </ul>
              )}
            </Section>

            <Section id="reviews" title={tr("tab.reviews")}>
              {l.reviews ? (
                <>
                  <ReviewSummaryBlock locale={locale} s={l.reviews} />
                  <div className="mt-2 flex flex-col gap-4">
                    {(reviews?.items ?? []).map((r) => (
                      <ReviewItem key={r.id} locale={locale} r={r} />
                    ))}
                  </div>
                  {l.reviews.count > 3 && (
                    <Link
                      href={`/listing/${l.slug}/reviews`}
                      className="flex min-h-11 items-center font-semibold"
                    >
                      {tr("review.readAll", { count: l.reviews.count })}
                    </Link>
                  )}
                </>
              ) : (
                <p className="text-ink-muted">{tr("review.none")}</p>
              )}
            </Section>

            <Section id="location" title={tr("tab.location")}>
              <MapView
                pins={[]}
                circles={[
                  {
                    lat: l.approx_location.lat,
                    lng: l.approx_location.lng,
                    radiusM: l.approx_location.radius_m,
                  },
                ]}
                label={tr("location.approx")}
                failedNote={tr("map.unavailable")}
                height={220}
              />
              <span className="text-small text-ink-muted">{tr("location.approx")}</span>
              {l.nearby.length > 0 && (
                <ul
                  aria-label={tr("location.nearby")}
                  className="grid grid-cols-1 gap-x-6 gap-y-2 text-small sm:grid-cols-3"
                >
                  {l.nearby.map((n) => (
                    <li key={n.name}>
                      {tr("location.distance", {
                        place: locale === "te" && n.name_te ? n.name_te : n.name,
                        distance: formatDistance(locale, n.distance_m),
                      })}
                    </li>
                  ))}
                </ul>
              )}
            </Section>
          </div>

          <aside
            aria-label={tr("listing.bookCard")}
            className="flex flex-col gap-3 rounded-panel border border-line p-5 lg:sticky lg:top-20 lg:w-[21.25rem]"
          >
            <RentCard
              slug={l.slug}
              bookingAmountPaise={l.booking_amount_paise}
              rooms={l.rooms}
              rentFromPaise={l.rent_from_paise ?? null}
              fresh={l.fresh}
              locale={locale}
            >
              <ShortlistButton
                propertyId={l.id}
                name={l.name}
                initial={saved}
                locale={locale}
                variant="button"
              />
              <span className="text-small text-ink-muted">{tr("listing.shortlistHint")}</span>
            </RentCard>
            <div className="flex items-center gap-2.5 border-t border-line pt-3">
              <span
                aria-hidden
                className="flex size-9 items-center justify-center rounded-full bg-surface-subtle font-semibold text-ink-hover"
              >
                {l.manager_name.charAt(0)}
              </span>
              <span className="flex flex-col">
                <b className="text-label">{tr("listing.managedBy", { name: l.manager_name })}</b>
                {l.reply_minutes != null && (
                  <span className="text-small text-ink-muted">
                    {replyTimeText(locale, l.reply_minutes)}
                  </span>
                )}
              </span>
            </div>
          </aside>
        </div>
      </div>
    </PublicShell>
  );
}
