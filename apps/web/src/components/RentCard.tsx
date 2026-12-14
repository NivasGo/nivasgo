import type { RoomType } from "@nivasgo/api-client";
import { bedsAvailableText, formatDayMonth, formatPaise, t, type Locale } from "@nivasgo/i18n";
import Link from "next/link";
import { roomTypeText } from "@/components/room-text";

/**
 * Sticky card on the listing page: the price, beds available by room type, then Schedule visit (ink)
 * and Request to book (outline). No payment is asked to send either.
 */
export function RentCard({
  rooms,
  rentFromPaise,
  fresh,
  locale,
  slug,
  bookingAmountPaise,
  children,
}: {
  rooms: RoomType[];
  rentFromPaise: number | null;
  fresh: boolean;
  locale: Locale;
  slug: string;
  bookingAmountPaise: number;
  children?: React.ReactNode;
}) {
  const sorted = [...rooms].sort(
    (a, b) => (b.available_beds ?? 0) - (a.available_beds ?? 0) || a.rent_paise - b.rent_paise,
  );
  const next = rooms
    .map((r) => r.next_available_on)
    .filter((d): d is string => !!d)
    .sort()[0];
  const anyAvailable = fresh && rooms.some((r) => r.available_beds);

  return (
    <div className="flex flex-col gap-4">
      {rentFromPaise != null && (
        <div>
          <span className="text-small text-ink-muted">{t(locale, "search.startsFrom")}</span>
          <div>
            <b className="type-h2 tabular-nums">{formatPaise(rentFromPaise)}</b>
            <span className="text-ink-muted"> {t(locale, "listing.perBedMonth")}</span>
          </div>
        </div>
      )}
      {sorted.length > 0 && (
        <div className="flex flex-col gap-1">
          <h2 className="text-label text-ink">{t(locale, "listing.bedsByRoom")}</h2>
          <ul className="flex flex-col divide-y divide-line">
            {sorted.map((r, i) => (
              <li key={i} className="flex items-start justify-between gap-3 py-2.5 text-small">
                <span className="flex flex-col">
                  <span className="font-medium text-ink">{roomTypeText(locale, r)}</span>
                  <span className="tabular-nums text-ink-muted">{formatPaise(r.rent_paise)}</span>
                </span>
                {fresh && (
                  <span
                    className={`shrink-0 text-right font-semibold ${
                      r.available_beds ? "text-available" : "text-ink-muted"
                    }`}
                  >
                    {r.available_beds
                      ? bedsAvailableText(locale, r.available_beds)
                      : r.next_available_on
                        ? t(locale, "rooms.fullFrom", {
                            date: formatDayMonth(locale, r.next_available_on),
                          })
                        : t(locale, "rooms.full")}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {fresh && !anyAvailable && (
        <span className="flex flex-col text-small">
          <b className="text-ink">{t(locale, "listing.noBedsNow")}</b>
          {next && (
            <span className="text-ink-muted">
              {t(locale, "listing.nextAvailable", { date: formatDayMonth(locale, next) })}
            </span>
          )}
        </span>
      )}
      <Link
        href={`/listing/${slug}/request?type=visit`}
        className="flex h-12 items-center justify-center rounded-chip bg-ink text-body font-semibold text-surface no-underline hover:bg-ink-hover hover:text-surface"
      >
        {t(locale, "scheduleVisit")}
      </Link>
      {anyAvailable && (
        <Link
          href={`/listing/${slug}/request?type=book`}
          className="flex h-12 items-center justify-center rounded-chip border border-ink text-body font-semibold text-ink no-underline hover:bg-surface-subtle"
        >
          {t(locale, "requestToBook")}
        </Link>
      )}
      <span className="text-small text-ink-muted">
        {t(locale, "listing.noPaymentNow", { amount: formatPaise(bookingAmountPaise) })}
      </span>
      {children}
    </div>
  );
}
