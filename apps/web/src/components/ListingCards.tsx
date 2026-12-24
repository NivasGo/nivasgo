import type { ListingCard } from "@nivasgo/api-client";
import {
  bedsAvailableText,
  formatClock,
  formatDayMonth,
  formatDistance,
  formatPaise,
  freshnessText,
  t,
  type Locale,
  type MessageKey,
} from "@nivasgo/i18n";
import Link from "next/link";
import { RatingLine } from "@/components/Reviews";
import { ShortlistButton } from "@/components/ShortlistButton";
import { Icon, type IconName } from "@/components/icons";
import { acText, factsLine, transitText } from "@/components/listing-text";
import { photoSrcSet } from "@/lib/photo-sizes";

export function VerifiedBadge({ locale, solid = false }: { locale: Locale; solid?: boolean }) {
  return (
    <span
      className={`inline-flex items-center rounded-chip px-2.5 py-1 text-label text-ink ${
        solid ? "bg-surface" : "bg-surface-subtle"
      }`}
    >
      {t(locale, "verified")}
    </span>
  );
}

/** Card photos are a full-width row on phones and a third to a half of the page from tablets up. */
const CARD_SIZES = "(min-width: 1024px) 19rem, (min-width: 640px) 45vw, 100vw";

function Cover({
  card,
  locale,
  className,
}: {
  card: ListingCard;
  locale: Locale;
  className: string;
}) {
  const photo = card.cover_photo;
  return photo ? (
    // eslint-disable-next-line @next/next/no-img-element -- CDN WebP, already resized by the pipeline
    <img
      src={photo.card_url ?? photo.url}
      srcSet={photoSrcSet(photo)}
      sizes={CARD_SIZES}
      alt={t(locale, "listing.photoAlt", {
        label: t(locale, `photo.label.${photo.label}` as MessageKey),
        name: card.name,
      })}
      width={photo.width}
      height={photo.height}
      loading="lazy"
      className={`size-full object-cover ${className}`}
    />
  ) : (
    <span className="flex size-full items-center justify-center text-small text-ink-muted">
      {t(locale, "card.noPhoto")}
    </span>
  );
}

/** "Hostel · Men": the kind of place, then who can stay. */
export function typeWho(locale: Locale, card: Pick<ListingCard, "kind" | "gender_policy">): string {
  return `${t(locale, `kind.${card.kind}`)} · ${t(locale, `who.${card.gender_policy}`)}`;
}

/**
 * Listing card (home grids): photo with Verified and a shortlist heart; "Type · who" in coral, the name, the
 * nearest metro/railway/bus point, a facts line ("3 meals · AC · gate 11:00 PM"); then the price per bed / month,
 * beds available in green and when availability was updated. Cards in a row are the same height.
 */
export function PlaceCard({
  card,
  locale,
  saved,
  level = 3,
}: {
  card: ListingCard;
  locale: Locale;
  saved: boolean;
  /** The heading level of the name: 3 under a section heading (home), 2 right under the page title. */
  level?: 2 | 3;
}) {
  const Heading = level === 2 ? "h2" : "h3";
  const href = `/listing/${card.slug}`;
  return (
    <article className="relative flex h-full flex-col overflow-hidden rounded-card border border-line bg-surface">
      <div className="relative aspect-[4/3] overflow-hidden bg-surface-subtle">
        <Link href={href} tabIndex={-1} aria-hidden="true">
          <Cover card={card} locale={locale} className="" />
        </Link>
        {card.verified && (
          <span className="absolute left-3 top-3">
            <VerifiedBadge locale={locale} solid />
          </span>
        )}
        <span className="absolute right-2 top-2 z-10">
          <ShortlistButton propertyId={card.id} name={card.name} initial={saved} locale={locale} />
        </span>
      </div>
      <div className="flex flex-1 flex-col gap-1 p-4">
        <p className="flex items-center justify-between gap-2 text-label">
          <span className="text-accent-text">{typeWho(locale, card)}</span>
          {card.rating != null && (card.review_count ?? 0) > 0 && (
            <span className="font-medium text-ink-muted">
              <RatingLine locale={locale} rating={card.rating} count={card.review_count ?? 0} />
            </span>
          )}
        </p>
        <Heading className="type-h3">
          <Link
            href={href}
            className="inline-flex min-h-11 items-center text-ink no-underline after:absolute after:inset-0 hover:text-ink-hover"
          >
            {card.name}
          </Link>
        </Heading>
        {card.transit && (
          <p className="flex items-center gap-1.5 text-small text-ink-muted">
            <Icon name={card.transit.mode} size={16} />
            {transitText(locale, card.transit)}
          </p>
        )}
        <p className="text-small text-ink-muted">{factsLine(locale, card)}</p>
        <div className="mt-auto flex flex-wrap items-end justify-between gap-x-3 gap-y-1 pt-3">
          {card.rent_from_paise != null ? (
            <span>
              <b className="text-lead font-semibold tabular-nums">
                {formatPaise(card.rent_from_paise)}
              </b>{" "}
              <span className="text-small text-ink-muted">{t(locale, "card.aMonth")}</span>
            </span>
          ) : (
            <span />
          )}
          <span className="flex flex-col items-end text-small">
            {card.fresh && card.available_beds === 0 ? (
              <span className="font-semibold text-ink">{t(locale, "listing.noBedsNow")}</span>
            ) : (
              <span className="font-semibold text-available">
                {bedsAvailableText(locale, card.available_beds)}
              </span>
            )}
            {!card.fresh ? (
              <span className="font-semibold text-warn-text">{t(locale, "result.outOfDate")}</span>
            ) : (
              card.availability_updated_at && (
                <span className="text-ink-muted">
                  {freshnessText(locale, card.availability_updated_at)}
                </span>
              )
            )}
          </span>
        </div>
      </div>
    </article>
  );
}

/**
 * Search result (part B): horizontal on desktop (photo 300×210 left, details right), stacked on phones. Photo
 * with the shortlist heart and "1 / N"; "Type · who", the name, the nearest transit point (and the distance
 * from the person's office or college, when they chose one); a safety pill with 3+ reviews; up to five icon
 * facts; then "From ₹X per bed / month, meals included", beds available and when they were updated. Nothing is cut
 * with "…": the facts carry the detail instead of a long room summary.
 */
export function ResultRow({
  card,
  locale,
  saved,
  fromName,
}: {
  card: ListingCard;
  locale: Locale;
  saved: boolean;
  /** The place every card's distance is measured from (the "Distance from" place, or the place searched). */
  fromName?: string | null;
}) {
  const href = `/listing/${card.slug}`;
  // One reference place for every card: with it, the card's own nearest metro/bus point (a different one on
  // each card) is left out so distances can be compared.
  const fromLine = fromName && card.distance_m != null;
  const facts: { icon: IconName; text: string }[] = [
    ...(card.meals.length
      ? [{ icon: "meals" as const, text: t(locale, "result.mealsDay", { n: card.meals.length }) }]
      : []),
    { icon: card.has_ac ? ("snow" as const) : ("fan" as const), text: acText(locale, card) },
    ...(card.gate_closes_at
      ? [
          {
            icon: "gate" as const,
            text: t(locale, "result.gate", { time: formatClock(card.gate_closes_at) }),
          },
        ]
      : []),
    ...(card.cctv
      ? [
          {
            icon: "camera" as const,
            text: t(locale, "result.cctv", {
              n: card.cctv.cameras_working,
              date: formatDayMonth(locale, card.cctv.checked_at),
            }),
          },
        ]
      : []),
    ...(card.warden_on_site ? [{ icon: "warden" as const, text: t(locale, "result.warden") }] : []),
  ].slice(0, 5);
  return (
    <article className="relative flex flex-col overflow-hidden rounded-card border border-line bg-surface md:flex-row">
      {/* overflow-hidden + a block link: a portrait cover used to stretch the box (aspect-ratio grows with content). */}
      <div className="relative aspect-[4/3] shrink-0 overflow-hidden bg-surface-subtle [@media(max-height:700px)]:aspect-[16/10] md:aspect-auto md:h-[13.125rem] md:w-[17.5rem]">
        <Link href={href} tabIndex={-1} aria-hidden="true" className="block size-full">
          <Cover card={card} locale={locale} className="" />
        </Link>
        {(card.verified || card.safety_score != null) && (
          <span className="absolute left-3 top-3 flex flex-wrap items-center gap-1.5">
            {card.verified && <VerifiedBadge locale={locale} solid />}
            {/* Phones: the safety score sits on the photo too, so the name keeps the whole line. */}
            {card.safety_score != null && (
              <span className="flex items-center gap-1 rounded-chip bg-available-bg px-2 py-0.5 text-label text-available md:hidden">
                <Icon name="shield" size={14} />
                {t(locale, "result.safety", { score: card.safety_score.toFixed(1) })}
                <span className="sr-only">
                  {t(locale, "result.safetyLabel", { score: card.safety_score.toFixed(1) })}
                </span>
              </span>
            )}
          </span>
        )}
        <span className="absolute right-2 top-2 z-10">
          <ShortlistButton propertyId={card.id} name={card.name} initial={saved} locale={locale} />
        </span>
        {card.photo_count > 1 && (
          <span className="absolute bottom-2 left-2 rounded-chip bg-overlay-strong px-2.5 py-0.5 text-label tabular-nums text-surface max-md:left-auto max-md:right-2">
            {t(locale, "result.photoCount", { n: card.photo_count })}
          </span>
        )}
        {/* Phones: type and rating sit on the photo, so the first card fits above the tab bar on a 360x640 screen. */}
        <span className="absolute bottom-2 left-2 flex max-w-[75%] flex-wrap items-center gap-x-2 rounded-chip bg-overlay-strong px-2.5 py-0.5 text-label text-surface md:hidden">
          <span>{typeWho(locale, card)}</span>
          {card.rating != null && (card.review_count ?? 0) > 0 && (
            <RatingLine locale={locale} rating={card.rating} count={card.review_count ?? 0} />
          )}
        </span>
      </div>
      <div className="@container flex min-w-0 flex-1 flex-col gap-1 p-2.5 sm:gap-2 sm:p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-0.5">
            <p className="flex flex-wrap items-center gap-x-3 text-label max-md:hidden">
              <span className="text-accent-text">{typeWho(locale, card)}</span>
              {card.rating != null && (card.review_count ?? 0) > 0 && (
                <span className="font-medium text-ink-muted">
                  <RatingLine locale={locale} rating={card.rating} count={card.review_count ?? 0} />
                </span>
              )}
            </p>
            <h2 className="type-h3">
              <Link
                href={href}
                className="inline-flex items-center text-ink no-underline after:absolute after:inset-0 hover:text-ink-hover md:min-h-11"
              >
                {card.name}
              </Link>
            </h2>
          </div>
          {card.safety_score != null && (
            <span
              title={t(locale, "result.safetyLabel", { score: card.safety_score.toFixed(1) })}
              className="hidden shrink-0 items-center gap-1 rounded-chip bg-available-bg px-2.5 py-1 text-label text-available md:flex"
            >
              <Icon name="shield" size={14} />
              {t(locale, "result.safety", { score: card.safety_score.toFixed(1) })}
              <span className="sr-only">
                {t(locale, "result.safetyLabel", { score: card.safety_score.toFixed(1) })}
              </span>
            </span>
          )}
        </div>
        {card.transit && !fromLine && (
          <p className="flex items-center gap-1.5 text-small text-ink-muted max-md:hidden">
            <Icon name={card.transit.mode} size={16} className="shrink-0" />
            {transitText(locale, card.transit)}
          </p>
        )}
        {fromLine && card.distance_m != null && (
          <p className="flex items-center gap-1.5 text-small font-semibold text-ink">
            <Icon name="pin" size={16} className="shrink-0" />
            {t(locale, "card.transit", {
              distance: formatDistance(locale, card.distance_m),
              place: fromName,
            })}
          </p>
        )}
        <ul className="flex flex-wrap gap-x-3 gap-y-0 text-label leading-snug text-ink sm:text-small sm:gap-x-4 sm:gap-y-1.5 sm:leading-normal">
          {card.transit && !fromLine && (
            <li className="flex items-center gap-1.5 text-ink-muted md:hidden">
              <Icon name={card.transit.mode} size={16} className="shrink-0" />
              {transitText(locale, card.transit)}
            </li>
          )}
          {facts.map((f) => (
            <li key={f.text} className="flex items-center gap-1.5">
              <Icon name={f.icon} size={16} className="shrink-0 text-ink-muted" />
              {f.text}
            </li>
          ))}
        </ul>
        <div className="mt-auto flex flex-wrap items-end justify-between gap-x-4 gap-y-1 border-t border-line pt-2 sm:pt-3">
          {card.rent_from_paise != null ? (
            <p className="flex flex-wrap items-baseline gap-x-1.5 max-md:basis-full md:gap-x-2">
              <b className="text-body font-semibold tabular-nums text-ink md:text-lead">
                {t(locale, "result.fromRent", { price: formatPaise(card.rent_from_paise) })}
              </b>{" "}
              {/* Smaller type after the price; it drops to the next line only when the line is full (large font). */}
              <span className="text-label font-normal text-ink-muted max-md:whitespace-nowrap">
                {t(locale, "card.aMonth")}
                {card.food_included ? ` · ${t(locale, "result.mealsIncludedCap")}` : ""}
              </span>
            </p>
          ) : (
            <span />
          )}
          <p className="flex flex-wrap items-baseline gap-x-2 text-small">
            {card.fresh && card.available_beds === 0 ? (
              <span className="font-semibold text-ink">{t(locale, "listing.noBedsNow")}</span>
            ) : (
              <span className="font-semibold text-available">
                {bedsAvailableText(locale, card.available_beds)}
              </span>
            )}
            {!card.fresh ? (
              <span className="font-semibold text-warn-text">{t(locale, "result.outOfDate")}</span>
            ) : (
              card.availability_updated_at && (
                <span className="text-ink-muted">
                  {freshnessText(locale, card.availability_updated_at)}
                </span>
              )
            )}
          </p>
        </div>
      </div>
    </article>
  );
}
