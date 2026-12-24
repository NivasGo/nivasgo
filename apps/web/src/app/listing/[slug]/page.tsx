import { getListing, listingReviews, problemCode, type ListingDetail } from "@nivasgo/api-client";
import {
  bedsAvailableText,
  formatClock,
  formatClockRange,
  formatClockShort,
  formatDayMonth,
  formatDistance,
  formatPaise,
  listText,
  t,
  type Locale,
  type MessageKey,
  istDayKey,
} from "@nivasgo/i18n";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";
import { Gallery } from "@/components/Gallery";
import { VerifiedBadge, typeWho } from "@/components/ListingCards";
import { MapView } from "@/components/MapView";
import { JsonLd, PublicShell } from "@/components/PublicShell";
import {
  BookingPanel,
  ListingSelection,
  PhoneBookingBar,
  RoomChooser,
} from "@/components/ListingBooking";
import { RatingLine, ReviewItem, ReviewSummaryBlock, replyTimeText } from "@/components/Reviews";
import { ShareButton } from "@/components/ShareButton";
import { ShortlistButton } from "@/components/ShortlistButton";
import { Icon, type IconName } from "@/components/icons";
import { amenityLabel, transitText } from "@/components/listing-text";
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
  const meals = l.meals.map((m) => tr(`meal.${m}`));
  const site = siteUrl();

  const rules = [
    ...(l.gate_closes_at ? [tr("rule.gate", { time: formatClock(l.gate_closes_at) })] : []),
    tr("rule.notice", { days: l.notice_days }),
    ...(l.visitors_until ? [tr("rule.visitors", { time: formatClock(l.visitors_until) })] : []),
    ...l.house_rules.map((r) => tr(`rule.${r}` as MessageKey)),
  ];
  // Part C: the facts the redesigned page shows.
  const allChecks = l.verification.all_checks ?? [];
  const updated = l.availability_updated_at ?? l.last_verified_at;
  const updatedDays = updated
    ? Math.max(
        0,
        Math.round(
          (Date.parse(new Date().toISOString().slice(0, 10)) -
            Date.parse(new Date(updated).toISOString().slice(0, 10))) /
            86_400_000,
        ),
      )
    : null;
  const bedsUpdated =
    updatedDays == null
      ? null
      : updatedDays === 0
        ? tr("listing.bedsUpdated.today")
        : updatedDays === 1
          ? tr("listing.bedsUpdated.yesterday")
          : tr("listing.bedsUpdated.days", { days: updatedDays });
  const passed = allChecks.filter((c) => c.status === "valid" || c.status === "expiring").length;
  const cctv = l.verification.cctv;
  // The Safe Stay badge also needs every current resident police-verified (a yes/no, never a count).
  const police = l.verification.residents_police_verified;
  const sameDeposit = new Set(l.rooms.map((r) => r.deposit_paise)).size === 1;
  const keyFacts: { icon: IconName; title: string; lines: string[] }[] = [
    {
      icon: "meals",
      title: tr("kf.meals"),
      lines:
        l.food_included && l.meals.length
          ? [
              tr("kf.mealsValue", { n: l.meals.length }),
              l.food_nonveg ? tr("kf.vegNonveg") : tr("kf.vegOnly"),
            ]
          : [tr("kf.noMeals")],
    },
    {
      icon: "shield",
      title: tr("kf.verified"),
      lines: l.verification.checked_at
        ? [
            tr("kf.verifiedOn", { date: formatDayMonth(locale, l.verification.checked_at) }),
            tr("kf.checksPassed", {
              passed: passed + (cctv ? 1 : 0) + (police ? 1 : 0),
              total: allChecks.length + 2,
            }),
          ]
        : [tr("kf.notVerified")],
    },
    {
      icon: "camera",
      title: tr("kf.cctv"),
      lines: cctv
        ? [
            tr("kf.cctvWorking", { working: cctv.cameras_working, total: cctv.cameras_total }),
            tr("kf.verifiedOn", { date: formatDayMonth(locale, cctv.checked_at) }),
          ]
        : [tr("kf.noCctv")],
    },
    {
      icon: "warden",
      title: tr("kf.warden"),
      lines: [l.warden_on_site ? tr("kf.wardenYes") : tr("kf.wardenNo")],
    },
    {
      icon: "gate",
      title: tr("kf.hours"),
      lines: [
        ...(l.gate_closes_at ? [tr("kf.gate", { time: formatClockShort(l.gate_closes_at) })] : []),
        ...(l.visitors_until
          ? [
              l.visitors_from
                ? tr("kf.visitorsRange", {
                    range: formatClockRange(l.visitors_from, l.visitors_until),
                  })
                : tr("kf.visitorsUntil", { until: formatClockShort(l.visitors_until) }),
            ]
          : []),
      ].concat(l.gate_closes_at || l.visitors_until ? [] : [tr("kf.noHours")]),
    },
    {
      icon: "wallet",
      title: tr("kf.deposit"),
      lines: [
        sameDeposit && l.rooms[0]
          ? tr("kf.depositAmount", { amount: formatPaise(l.rooms[0].deposit_paise) })
          : tr("kf.depositVaries"),
        tr("kf.notice", { days: l.notice_days }),
      ],
    },
  ];
  const includesText = l.rent_includes.length
    ? listText(
        locale,
        l.rent_includes.map((x) => tr(`include.${x}` as MessageKey)),
      )
    : null;
  const electricityText =
    l.electricity.terms === "included"
      ? tr("elec.included")
      : l.electricity.terms === "fixed" && l.electricity.fixed_paise != null
        ? tr("elec.fixed", { amount: formatPaise(l.electricity.fixed_paise) })
        : l.electricity.unit_paise != null
          ? tr("elec.meteredRate", { rate: formatPaise(l.electricity.unit_paise) })
          : tr("elec.metered");
  // This week's menu: today and the next three days, today highlighted; the full week behind a link.
  // "Today" is India's day (Asia/Kolkata), not the server's or the browser's.
  const todayKey = istDayKey(new Date());
  const menuDays = DAYS.filter((d) => l.food_menu?.[d]);
  const start = Math.max(0, menuDays.indexOf(todayKey));
  const shownDays = [...menuDays.slice(start), ...menuDays.slice(0, start)].slice(0, 4);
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
      <div className="page flex flex-col gap-4 pb-28 pt-0 md:pt-4 lg:pb-12">
        <nav aria-label={tr("breadcrumb")} className="hidden text-small text-ink-muted md:block">
          <ol className="flex flex-wrap items-center gap-x-1 [&_a]:inline-flex [&_a]:min-h-11 [&_a]:min-w-11 [&_a]:items-center [&_a]:justify-center">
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
            {l.rent_from_paise != null && (
              <p className="flex flex-wrap items-baseline gap-x-2 md:hidden">
                <b className="text-lead font-semibold tabular-nums text-ink">
                  {tr("result.fromRent", { price: formatPaise(l.rent_from_paise) })}
                </b>
                <span className="text-label text-ink-muted">{tr("card.aMonth")}</span>
              </p>
            )}
            <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-ink-muted">
              <span>
                {locality}, {city}
              </span>
              {l.transit[0] && (
                <span className="flex items-center gap-1.5">
                  <Icon name={l.transit[0].mode} size={16} />
                  {transitText(locale, l.transit[0])}
                </span>
              )}
              {l.reviews && (
                <a href="#reviews" className="text-ink no-underline">
                  <RatingLine locale={locale} rating={l.reviews.rating} count={l.reviews.count} />
                </a>
              )}
              {l.fresh && bedsUpdated ? (
                <span className="font-semibold text-available">{bedsUpdated}</span>
              ) : (
                <span className="font-semibold text-warn-text">{tr("listing.outOfDate")}</span>
              )}
            </p>
          </div>
          <div className="hidden gap-2 md:flex">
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

        {/* Phones: the photo comes first, edge to edge, with Share and Shortlist as icons on it. */}
        <div className="relative max-md:order-first max-sm:-mx-gutter max-sm:[&_.rounded-photo]:rounded-none">
          <div className="absolute right-2 top-2 z-10 flex gap-2 md:hidden">
            <ShareButton
              variant="icon"
              label={tr("listing.share")}
              copiedLabel={tr("listing.linkCopied")}
              title={l.name}
            />
            <ShortlistButton propertyId={l.id} name={l.name} initial={saved} locale={locale} />
          </div>
          <Gallery
            photos={l.photos.map((p) => ({
              url: p.url,
              thumb_url: p.thumb_url,
              card_url: p.card_url,
              width: p.width,
              height: p.height,
              alt: photoAlt(p.label),
            }))}
            viewAllLabel={tr("listing.viewAllPhotos", { count: l.photos.length })}
            closeLabel={tr("listing.closePhotos")}
            dialogLabel={tr("listing.photos")}
            emptyLabel={tr("card.noPhoto")}
          />
        </div>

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

        <ListingSelection rooms={l.rooms} fresh={l.fresh}>
          <div className="flex flex-col gap-8 lg:flex-row lg:items-start lg:gap-10">
            <div className="flex min-w-0 flex-1 flex-col gap-10">
              <section
                id="overview"
                aria-label={tr("tab.overview")}
                className="flex scroll-mt-[calc(var(--spacing-header)+1rem)] flex-col gap-4"
              >
                <ul
                  aria-label={tr("kf.title")}
                  className="grid grid-cols-1 gap-px overflow-hidden rounded-card border border-line bg-line sm:grid-cols-2 lg:grid-cols-3"
                >
                  {keyFacts.map((f) => (
                    <li key={f.title} className="flex gap-3 bg-surface p-4">
                      <span className="flex size-10 shrink-0 items-center justify-center rounded-control bg-accent-tint text-accent">
                        <Icon name={f.icon} size={20} />
                      </span>
                      <span className="flex flex-col">
                        <b className="text-label text-ink-muted">{f.title}</b>
                        {f.lines.map((line) => (
                          <span key={line} className="text-small text-ink">
                            {line}
                          </span>
                        ))}
                      </span>
                    </li>
                  ))}
                </ul>
                {l.description && <p className="leading-relaxed text-ink">{l.description}</p>}
              </section>

              <Section id="rooms" title={tr("room.choose")}>
                <RoomChooser locale={locale} fresh={l.fresh} propertyId={l.id} />
                <div className="flex flex-col gap-1 text-small text-ink-muted">
                  {includesText && <span>{tr("rooms.includes", { items: includesText })}</span>}
                  <span className="flex items-center gap-1.5">
                    <Icon name="bolt" size={16} />
                    {electricityText}
                  </span>
                </div>
              </Section>

              <Section id="verification" title={tr("safety.section")}>
                <div className="flex flex-col gap-3 rounded-panel bg-surface-subtle p-4 md:p-6">
                  <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {allChecks.map((c) => {
                      const ok = c.status === "valid" || c.status === "expiring";
                      const expired = c.status === "expired";
                      return (
                        <li key={c.kind} className="flex gap-3 rounded-card bg-surface p-3.5">
                          <span
                            className={`flex size-8 shrink-0 items-center justify-center rounded-chip ${
                              ok
                                ? "bg-available-bg text-available"
                                : expired
                                  ? "bg-warn-bg text-warn-text"
                                  : "bg-surface-subtle text-ink-muted"
                            }`}
                          >
                            <Icon name={ok ? "check" : expired ? "alert" : "clock"} size={16} />
                          </span>
                          <span className="flex flex-col">
                            <b className="text-small font-semibold">{tr(`check.${c.kind}`)}</b>
                            <span
                              className={`text-small ${expired ? "font-semibold text-warn-text" : "text-ink-muted"}`}
                            >
                              {ok
                                ? c.valid_until
                                  ? tr("check.validTill2", {
                                      date: formatDayMonth(locale, c.valid_until),
                                    })
                                  : tr("check.noExpiry")
                                : expired
                                  ? tr("check.renewal")
                                  : tr("check.notYet")}
                            </span>
                          </span>
                        </li>
                      );
                    })}
                    <li className="flex gap-3 rounded-card bg-surface p-3.5">
                      <span
                        className={`flex size-8 shrink-0 items-center justify-center rounded-chip ${
                          cctv
                            ? "bg-available-bg text-available"
                            : "bg-surface-subtle text-ink-muted"
                        }`}
                      >
                        <Icon name={cctv ? "check" : "clock"} size={16} />
                      </span>
                      <span className="flex flex-col">
                        <b className="text-small font-semibold">{tr("check.cctvTitle")}</b>
                        <span className="text-small text-ink-muted">
                          {cctv
                            ? tr("check.cctvResult", {
                                working: cctv.cameras_working,
                                total: cctv.cameras_total,
                                date: formatDayMonth(locale, cctv.checked_at),
                              })
                            : tr("check.notYet")}
                        </span>
                      </span>
                    </li>
                    <li className="flex gap-3 rounded-card bg-surface p-3.5">
                      <span
                        className={`flex size-8 shrink-0 items-center justify-center rounded-chip ${
                          police
                            ? "bg-available-bg text-available"
                            : "bg-surface-subtle text-ink-muted"
                        }`}
                      >
                        <Icon name={police ? "check" : "clock"} size={16} />
                      </span>
                      <span className="flex flex-col">
                        <b className="text-small font-semibold">{tr("check.residentsPolice")}</b>
                        <span className="text-small text-ink-muted">
                          {police
                            ? tr("check.residentsPoliceDone")
                            : tr("check.residentsPoliceNot")}
                        </span>
                      </span>
                    </li>
                  </ul>
                  {l.verification.checked_at && (
                    <p className="flex items-center gap-2 text-small text-ink-muted">
                      <Icon name="shield" size={16} />
                      {tr("safety.checkedBy", {
                        date: formatDayMonth(locale, l.verification.checked_at),
                      })}
                    </p>
                  )}
                </div>
              </Section>

              {l.food_included && (
                <Section id="food" title={tr("tab.food")}>
                  <p className="flex flex-wrap items-center gap-2">
                    <span className="flex items-center gap-1.5 rounded-chip bg-available-bg px-3 py-1 text-small font-semibold text-available">
                      <Icon name="leaf" size={14} />
                      {tr("food.veg")}
                    </span>
                    {l.food_nonveg && (
                      <span className="flex items-center gap-1.5 rounded-chip bg-danger-bg px-3 py-1 text-small font-semibold text-danger">
                        <Icon name="drumstick" size={14} />
                        {tr("food.nonveg")}
                      </span>
                    )}
                    {meals.length > 0 && (
                      <span className="text-small text-ink-muted">
                        {tr("menu.meals", { meals: listText(locale, meals) })}
                      </span>
                    )}
                  </p>
                  {l.food_menu && shownDays.length > 0 && (
                    <div className="flex flex-col gap-2">
                      <b className="text-small">{tr("menu.thisWeek")}</b>
                      <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                        {shownDays.map((d) => (
                          <li
                            key={d}
                            className={`flex flex-col gap-1 rounded-card border p-3 text-small ${
                              d === todayKey ? "border-ink bg-surface" : "border-line bg-surface"
                            }`}
                          >
                            <b className="flex items-center justify-between">
                              {tr(`day.${d}`)}
                              {d === todayKey && (
                                <span className="rounded-chip bg-ink px-2 py-0.5 text-label text-surface">
                                  {tr("menu.today")}
                                </span>
                              )}
                            </b>
                            {MEALS.filter((m) => l.meals.includes(m)).map((m) => (
                              <span key={m} className="text-ink-muted">
                                <span className="text-ink">{tr(`meal.${m}`)}:</span>{" "}
                                {l.food_menu?.[d]?.[m] ?? "—"}
                              </span>
                            ))}
                          </li>
                        ))}
                      </ul>
                      {menuDays.length > shownDays.length && (
                        <details className="group">
                          <summary className="flex min-h-11 cursor-pointer items-center font-semibold">
                            {tr("menu.fullWeek")}
                          </summary>
                          <ul className="grid gap-2 pt-2 sm:grid-cols-2 lg:grid-cols-4">
                            {menuDays.map((d) => (
                              <li
                                key={d}
                                className="flex flex-col gap-1 rounded-card border border-line p-3 text-small"
                              >
                                <b>{tr(`day.${d}`)}</b>
                                {MEALS.filter((m) => l.meals.includes(m)).map((m) => (
                                  <span key={m} className="text-ink-muted">
                                    <span className="text-ink">{tr(`meal.${m}`)}:</span>{" "}
                                    {l.food_menu?.[d]?.[m] ?? "—"}
                                  </span>
                                ))}
                              </li>
                            ))}
                          </ul>
                        </details>
                      )}
                    </div>
                  )}
                </Section>
              )}

              {l.amenities.length > 0 && (
                <Section id="amenities" title={tr("tab.amenities")}>
                  <ul className="grid grid-cols-2 gap-x-4 gap-y-2.5 sm:grid-cols-4">
                    {l.amenities.map((a) => (
                      <li key={a} className="flex items-center gap-2">
                        <Icon name="check" size={16} className="shrink-0 text-ink-muted" />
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

              <Section id="reviews" title={tr("reviews.title")}>
                {l.reviews ? (
                  <>
                    <p className="text-small text-ink-muted">
                      {l.reviews.count === 1
                        ? tr("reviews.basisOne")
                        : tr("reviews.basis", { n: l.reviews.count })}
                    </p>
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
              className="flex flex-col gap-3 rounded-panel border border-line bg-surface p-5 lg:sticky lg:top-[calc(var(--spacing-header)+1rem)] lg:w-[22.5rem]"
            >
              <BookingPanel
                locale={locale}
                slug={l.slug}
                fresh={l.fresh}
                updatedText={bedsUpdated}
                bookingAmountPaise={l.booking_amount_paise}
                includes={includesText}
                managerName={l.manager_name}
                payeeName={l.payee_name}
              />
              <ShortlistButton
                propertyId={l.id}
                name={l.name}
                initial={saved}
                locale={locale}
                variant="button"
              />
              {l.reply_minutes != null && (
                <span className="text-small text-ink-muted">
                  {replyTimeText(locale, l.reply_minutes)}
                </span>
              )}
            </aside>
          </div>
          <PhoneBookingBar locale={locale} slug={l.slug} fresh={l.fresh} />
        </ListingSelection>
      </div>
    </PublicShell>
  );
}
