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
import {
  acText,
  amenityLabel,
  foodText,
  localityName,
  sharingText,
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

/** Home grid card (4 per row on desktop, 1 on phones). */
export function ListingTile({
  card,
  locale,
  saved,
}: {
  card: ListingCard;
  locale: Locale;
  saved: boolean;
}) {
  const href = `/listing/${card.slug}`;
  return (
    <article className="relative flex flex-col gap-2">
      <div className="relative aspect-[4/3] overflow-hidden rounded-card bg-surface-subtle">
        <Link href={href} tabIndex={-1} aria-hidden="true">
          <Cover card={card} locale={locale} className="" />
        </Link>
        {card.verified && (
          <span className="absolute left-2 top-2">
            <VerifiedBadge locale={locale} solid />
          </span>
        )}
        <span className="absolute right-1 top-1">
          <ShortlistButton propertyId={card.id} name={card.name} initial={saved} locale={locale} />
        </span>
      </div>
      <Link href={href} className="truncate text-body font-semibold text-ink no-underline">
        {card.name}
      </Link>
      <span className="-mt-1 text-small text-ink-muted">{place(locale, card)}</span>
      {card.rating != null && (card.review_count ?? 0) > 0 && (
        <span className="text-small">
          <RatingLine locale={locale} rating={card.rating} count={card.review_count ?? 0} />
        </span>
      )}
      <span className="text-small font-medium text-available">
        {bedsAvailableText(locale, card.available_beds)}
      </span>
      {card.rent_from_paise != null && (
        <span>
          <b className="text-body">{formatPaise(card.rent_from_paise)}</b>
          <span className="text-small text-ink-muted"> {t(locale, "card.onwards")}</span>
        </span>
      )}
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
      <div className="relative aspect-[4/3] shrink-0 overflow-hidden rounded-control bg-surface-subtle sm:aspect-auto sm:h-[186px] sm:w-[248px]">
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
      <div className="flex shrink-0 flex-row items-end justify-between gap-1 border-line sm:w-[180px] sm:flex-col sm:border-l sm:pl-4">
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
