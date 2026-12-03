import type { ListingCard } from "@nivasgo/api-client";
import {
  bedsAvailableText,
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
import { Icon } from "@/components/icons";
import {
  acText,
  amenityLabel,
  factsLine,
  foodText,
  localityName,
  sharingText,
  transitText,
} from "@/components/listing-text";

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
      src={photo.url}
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

function place(locale: Locale, card: ListingCard): string {
  const loc = localityName(locale, card);
  return card.distance_m != null ? `${loc} · ${formatDistance(locale, card.distance_m)}` : loc;
}

/** "Hostel · Men": the kind of place, then who can stay. */
export function typeWho(locale: Locale, card: Pick<ListingCard, "kind" | "gender_policy">): string {
  return `${t(locale, `kind.${card.kind}`)} · ${t(locale, `who.${card.gender_policy}`)}`;
}

/**
 * Listing card (home grids): photo with Verified and a shortlist heart; "Type · who" in coral, the name, the
 * nearest metro/railway/bus point, a facts line ("3 meals · AC · gate 11:00 PM"); then the price a month,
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
            className="text-ink no-underline after:absolute after:inset-0 hover:text-ink-hover"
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
            <span className="font-semibold text-available">
              {bedsAvailableText(locale, card.available_beds)}
            </span>
            {card.availability_updated_at && (
              <span className="text-ink-muted">
                {freshnessText(locale, card.availability_updated_at)}
              </span>
            )}
          </span>
        </div>
      </div>
    </article>
  );
}

/** Search result row (design: photo · details · price column); stacks on phones. */
export function ResultRow({
  card,
  locale,
  saved,
}: {
  card: ListingCard;
  locale: Locale;
  saved: boolean;
}) {
  const href = `/listing/${card.slug}`;
  const tags = [
    sharingText(locale, card.sharing_options),
    acText(locale, card),
    foodText(locale, card),
  ]
    .filter(Boolean)
    .join(" · ");
  const amenities = card.amenities
    .slice(0, 4)
    .map((a) => amenityLabel(locale, a))
    .join(" · ");
  return (
    <article className="flex flex-col gap-3 rounded-card border border-line bg-surface p-3 sm:flex-row sm:gap-4">
      <div className="relative aspect-[4/3] shrink-0 overflow-hidden rounded-control bg-surface-subtle sm:aspect-auto sm:h-[11.625rem] sm:w-[15.5rem]">
        <Link href={href} tabIndex={-1} aria-hidden="true">
          <Cover card={card} locale={locale} className="" />
        </Link>
        {card.photo_count > 0 && (
          <span className="absolute bottom-2 right-2 rounded bg-ink/70 px-1.5 py-0.5 text-small text-surface">
            {t(locale, "card.photos", { n: card.photo_count })}
          </span>
        )}
        <span className="absolute right-1 top-1">
          <ShortlistButton propertyId={card.id} name={card.name} initial={saved} locale={locale} />
        </span>
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-body font-semibold">
            <Link href={href} className="text-ink no-underline hover:text-ink">
              {card.name}
            </Link>
          </h2>
          {card.verified && <VerifiedBadge locale={locale} />}
        </div>
        <span className="text-small text-ink-muted">
          {place(locale, card)}
          {card.rating != null && (card.review_count ?? 0) > 0 && (
            <>
              {" · "}
              <RatingLine locale={locale} rating={card.rating} count={card.review_count ?? 0} />
            </>
          )}
        </span>
        <span className="text-small text-ink">{tags}</span>
        {amenities && <span className="text-small text-ink-muted">{amenities}</span>}
        <span className="mt-auto text-small font-medium text-available">
          {bedsAvailableText(locale, card.available_beds)}
          {card.last_verified_at && ` · ${freshnessText(locale, card.last_verified_at)}`}
        </span>
      </div>
      <div className="flex shrink-0 flex-row items-end justify-between gap-1 border-line sm:w-[11.25rem] sm:flex-col sm:border-l sm:pl-4">
        <div className="flex flex-col sm:mt-auto sm:items-end">
          <span className="text-small text-ink-muted">{t(locale, "search.startsFrom")}</span>
          {card.rent_from_paise != null && (
            <b className="type-h3">{formatPaise(card.rent_from_paise)}</b>
          )}
          <span className="text-small text-ink-muted">{t(locale, "perBedMonth")}</span>
        </div>
        <Link
          href={href}
          className="flex h-11 items-center justify-center rounded-chip bg-ink px-4 font-semibold text-surface no-underline hover:text-surface sm:mt-2 sm:h-9 sm:w-full hover:bg-ink-hover"
        >
          {t(locale, "search.viewDetails")}
        </Link>
        <Link
          href={`/listing/${card.slug}/request?type=visit`}
          className="hidden h-9 w-full items-center justify-center rounded-control border border-line-input font-medium text-ink no-underline sm:flex"
        >
          {t(locale, "scheduleVisit")}
        </Link>
      </div>
    </article>
  );
}
