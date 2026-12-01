"use client";

import type { RoomType } from "@nivasgo/api-client";
import { bedsAvailableText, formatDayMonth, formatPaise, t, type Locale } from "@nivasgo/i18n";
import Link from "next/link";
import { useId, useState } from "react";
import { roomTypeText } from "@/components/room-text";

/** Sticky card on the listing page: price, room type, availability for the chosen room type. */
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
  const id = useId();
  const sorted = [...rooms].sort(
    (a, b) => (b.available_beds ?? 0) - (a.available_beds ?? 0) || a.rent_paise - b.rent_paise,
  );
  const [index, setIndex] = useState(0);
  const room = sorted[index];
  const next = rooms
    .map((r) => r.next_available_on)
    .filter((d): d is string => !!d)
    .sort()[0];

  return (
    <div className="flex flex-col gap-3">
      {rentFromPaise != null && (
        <div>
          <span className="text-caption text-ink-600">{t(locale, "search.startsFrom")}</span>
          <div>
            <b className="text-[22px]">{formatPaise(rentFromPaise)}</b>
            <span className="text-ink-600"> {t(locale, "listing.perBedMonth")}</span>
          </div>
        </div>
      )}
      {sorted.length > 0 && (
        <label
          htmlFor={`${id}-room`}
          className="flex flex-col gap-1 text-caption font-medium text-ink-700"
        >
          {t(locale, "rooms.type")}
          <select
            id={`${id}-room`}
            value={index}
            onChange={(e) => setIndex(Number(e.target.value))}
            className="h-11 rounded-control border border-line-input bg-ground px-2 text-body text-ink-900"
          >
            {sorted.map((r, i) => (
              <option key={i} value={i}>
                {roomTypeText(locale, r)} · {formatPaise(r.rent_paise)}
              </option>
            ))}
          </select>
        </label>
      )}
      {room && fresh && (
        <span
          className={`text-[13px] font-medium ${room.available_beds ? "text-available" : "text-ink-700"}`}
        >
          {room.available_beds
            ? bedsAvailableText(locale, room.available_beds)
            : room.next_available_on
              ? t(locale, "rooms.fullFrom", { date: formatDayMonth(room.next_available_on) })
              : t(locale, "rooms.full")}
        </span>
      )}
      {fresh && rooms.every((r) => !r.available_beds) && (
        <span className="text-[13px] text-ink-700">
          {next
            ? t(locale, "listing.nextAvailable", { date: formatDayMonth(next) })
            : t(locale, "listing.noBedsNow")}
        </span>
      )}
      {fresh && rooms.some((r) => r.available_beds) && (
        <Link
          href={`/listing/${slug}/request?type=book`}
          className="flex h-11 items-center justify-center rounded-control bg-teal-700 text-[15px] font-semibold text-ground no-underline hover:text-ground"
        >
          {t(locale, "requestToBook")}
        </Link>
      )}
      <Link
        href={`/listing/${slug}/request?type=visit`}
        className="flex h-11 items-center justify-center rounded-control border border-teal-700 text-[15px] font-semibold text-teal-700 no-underline"
      >
        {t(locale, "scheduleVisit")}
      </Link>
      <span className="text-caption text-ink-600">
        {t(locale, "listing.noPaymentNow", { amount: formatPaise(bookingAmountPaise) })}
      </span>
      {children}
    </div>
  );
}
