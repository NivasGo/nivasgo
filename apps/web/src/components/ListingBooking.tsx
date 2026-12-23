"use client";

import type { RoomType } from "@nivasgo/api-client";
import {
  bedsAvailableText,
  errorMessage,
  formatDayMonth,
  formatPaise,
  t,
  type Locale,
} from "@nivasgo/i18n";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createContext, useContext, useState, useTransition, type ReactNode } from "react";
import { notifyMe } from "@/app/listing/[slug]/waitlist-actions";
import { Icon } from "@/components/icons";
import { rentUnit, roomTypeText } from "@/components/room-text";
import { DateField } from "@/components/DateField";

/** A room type's stable key in URLs (the request form preselects it): sharing-ac-bath-rent. */
export const roomKey = (r: RoomType) =>
  `${r.sharing}-${r.ac ? 1 : 0}-${r.attached_bath ? 1 : 0}-${r.rent_paise}`;

type Selection = { rooms: RoomType[]; selected: number; select: (i: number) => void };
const Ctx = createContext<Selection | null>(null);

/**
 * The listing page's room choice (part C): "Choose a room" in the main column and the booking panel in the
 * side column (a bottom bar on phones) share it. Starts on the first room with a bed available; a full room offers Notify me, never Select.
 */
export function ListingSelection({
  rooms,
  fresh = true,
  children,
}: {
  rooms: RoomType[];
  fresh?: boolean;
  children: ReactNode;
}) {
  // The first room (in the listing's order) with a bed; else the first not confirmed full; else the first.
  const open = rooms.findIndex((r) => fresh && (r.available_beds ?? 0) > 0);
  const notFull = rooms.findIndex((r) => !(fresh && r.available_beds === 0));
  const [selected, select] = useState(open >= 0 ? open : Math.max(0, notFull));
  return <Ctx.Provider value={{ rooms, selected, select }}>{children}</Ctx.Provider>;
}

function useSelection(): Selection {
  const s = useContext(Ctx);
  if (!s) throw new Error("ListingSelection missing");
  return s;
}

/** One card per room type: title, details, price per bed, beds available, Select / Selected. */
export function RoomChooser({
  locale,
  fresh,
  propertyId,
}: {
  locale: Locale;
  fresh: boolean;
  propertyId?: string;
}) {
  const { rooms, selected, select } = useSelection();
  return (
    <ul className="grid gap-3 sm:grid-cols-2">
      {rooms.map((r, i) => {
        const full = fresh && r.available_beds === 0;
        const on = i === selected;
        return (
          <li key={roomKey(r)}>
            <div
              className={`flex h-full flex-col gap-2 rounded-card border p-4 ${
                on ? "border-ink ring-1 ring-ink" : "border-line"
              } ${full ? "bg-surface-subtle text-ink-muted" : "bg-surface"}`}
            >
              <div className="flex items-start justify-between gap-2">
                <b className="font-semibold">{roomTypeText(locale, r)}</b>
                {full && (
                  <span className="rounded-chip bg-line px-2.5 py-0.5 text-label text-ink-muted">
                    {t(locale, "room.fullTag")}
                  </span>
                )}
              </div>
              <span>
                <b className={`text-lead tabular-nums ${full ? "" : "text-ink"}`}>
                  {formatPaise(r.rent_paise)}
                </b>{" "}
                <span className="text-small">{rentUnit(locale, r.sharing)}</span>
              </span>
              {/* A full room says "Full" once (the tag), unless it has a date it frees up. */}
              {!(full && !r.next_available_on) && (
                <span className={`text-small font-semibold ${full ? "" : "text-available"}`}>
                  {!fresh || r.available_beds == null
                    ? t(locale, "rooms.notConfirmed")
                    : r.available_beds > 0
                      ? bedsAvailableText(locale, r.available_beds)
                      : r.next_available_on
                        ? t(locale, "rooms.fullFrom", {
                            date: formatDayMonth(locale, r.next_available_on),
                          })
                        : t(locale, "rooms.full")}
                </span>
              )}
              {!full && (
                <button
                  type="button"
                  aria-pressed={on}
                  onClick={() => select(i)}
                  className={`mt-auto flex h-11 items-center justify-center rounded-chip font-semibold ${
                    on
                      ? "bg-ink text-surface"
                      : "border border-line-input bg-surface text-ink hover:bg-surface-subtle"
                  }`}
                >
                  {on ? t(locale, "room.selected") : t(locale, "room.select")}
                </button>
              )}
              {full && propertyId && <NotifyMe locale={locale} propertyId={propertyId} room={r} />}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/** "Notify me" on a full room type (part A2): logged-out visitors log in first and come back here. */
function NotifyMe({
  locale,
  propertyId,
  room,
}: {
  locale: Locale;
  propertyId: string;
  room: RoomType;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (done)
    return (
      <p role="status" className="text-small font-semibold text-ink">
        {t(locale, "room.notifyOn")}
      </p>
    );
  return (
    <>
      <button
        type="button"
        disabled={pending}
        onClick={() =>
          start(async () => {
            setError(null);
            const r = await notifyMe({
              propertyId,
              sharing: room.sharing,
              ac: room.ac,
              attachedBath: room.attached_bath,
              rentPaise: room.rent_paise,
            });
            if (r.ok) setDone(true);
            else if (r.code === "unauthenticated")
              router.push(`/login?next=${encodeURIComponent(window.location.pathname)}`);
            else setError(errorMessage(locale, r.code));
          })
        }
        className="flex h-11 items-center justify-center gap-1.5 rounded-chip border border-line-input bg-surface font-semibold text-ink hover:bg-surface-subtle disabled:opacity-60"
      >
        <Icon name="bell" size={18} />
        {t(locale, "room.notifyMe")}
      </button>
      {error && (
        <p role="alert" className="text-small text-danger">
          {error}
        </p>
      )}
    </>
  );
}

type PanelProps = {
  locale: Locale;
  slug: string;
  fresh: boolean;
  updatedText: string | null;
  bookingAmountPaise: number;
  includes: string | null;
  managerName: string;
  payeeName: string;
};

/**
 * The booking panel (sticky in the side column): the selected room and price, beds and when updated, a
 * move-in date, the cost box (monthly rent, deposit, total before move-in and how it is split), Request to
 * book and Schedule visit, and who manages the place. Amounts are the listing's real settings.
 */
export function BookingPanel(p: PanelProps) {
  const { locale } = p;
  const { rooms, selected } = useSelection();
  const r = rooms[selected];
  const [moveIn, setMoveIn] = useState("");
  if (!r) return null;
  const full = p.fresh && r.available_beds === 0;
  const canBook = p.fresh && (r.available_beds ?? 0) > 0;
  const bookHref = `/listing/${p.slug}/request?type=book&room=${roomKey(r)}${
    moveIn ? `&move_in=${moveIn}` : ""
  }`;
  const row = "flex items-baseline justify-between gap-3";
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-0.5">
        <span className="text-label text-ink-muted">{t(locale, "book.selectedRoom")}</span>
        <b className="text-lead font-semibold">{roomTypeText(locale, r)}</b>
        <span>
          <b className="type-h2 tabular-nums" data-testid="panel-price">
            {formatPaise(r.rent_paise)}
          </b>{" "}
          <span className="text-ink-muted">{rentUnit(locale, r.sharing)}</span>
        </span>
        {p.fresh && r.available_beds != null && (
          <span
            className={`text-small font-semibold ${full ? "text-ink-muted" : "text-available"}`}
          >
            {full ? t(locale, "rooms.full") : bedsAvailableText(locale, r.available_beds)}
            {p.updatedText && (
              <span className="font-normal text-ink-muted"> · {p.updatedText}</span>
            )}
          </span>
        )}
      </div>
      <label className="flex flex-col gap-1">
        <span className="text-label">{t(locale, "book.moveIn")}</span>
        <DateField
          locale={locale}
          value={moveIn}
          onChange={(v) => setMoveIn(v)}
          className="min-h-11 rounded-control border border-line-input bg-surface px-3"
        />
      </label>
      <dl className="flex flex-col gap-2 rounded-card bg-surface-subtle p-4" data-testid="cost-box">
        <div className={row}>
          <dt>{t(locale, "book.monthlyRent")}</dt>
          <dd className="tabular-nums" data-testid="cost-rent">
            {formatPaise(r.rent_paise)}
          </dd>
        </div>
        {p.includes && (
          <p className="-mt-1 text-small text-ink-muted">
            {t(locale, "book.includes", { items: p.includes })}
          </p>
        )}
        <div className={row}>
          <dt className="flex flex-col">
            {t(locale, "book.deposit")}
            <span className="text-small text-ink-muted">{t(locale, "book.depositNote")}</span>
          </dt>
          <dd className="tabular-nums" data-testid="cost-deposit">
            {formatPaise(r.deposit_paise)}
          </dd>
        </div>
        <div className={`${row} border-t border-line pt-2 font-semibold`}>
          <dt>{t(locale, "book.total")}</dt>
          <dd className="tabular-nums" data-testid="cost-total">
            {formatPaise(r.rent_paise + r.deposit_paise)}
          </dd>
        </div>
        <p className="text-small text-ink-muted">
          {t(locale, "book.split", { amount: formatPaise(p.bookingAmountPaise) })}
        </p>
      </dl>
      {full && <p className="text-small text-ink-muted">{t(locale, "book.full")}</p>}
      {canBook ? (
        <Link
          href={bookHref}
          className="flex h-12 items-center justify-center rounded-chip bg-ink font-semibold text-surface no-underline hover:bg-ink-hover hover:text-surface"
        >
          {t(locale, "requestToBook")}
        </Link>
      ) : null}
      <Link
        href={`/listing/${p.slug}/request?type=visit`}
        className={`flex h-12 items-center justify-center rounded-chip font-semibold no-underline ${
          canBook
            ? "border border-ink text-ink hover:bg-surface-subtle"
            : "bg-ink text-surface hover:bg-ink-hover hover:text-surface"
        }`}
      >
        {t(locale, "scheduleVisit")}
      </Link>
      <p className="text-small text-ink-muted">{t(locale, "book.payNothing")}</p>
      <p className="flex items-center gap-2.5 border-t border-line pt-3">
        <span
          aria-hidden
          className="flex size-9 items-center justify-center rounded-full bg-surface-subtle font-semibold text-ink-hover"
        >
          {p.managerName.charAt(0)}
        </span>
        <span className="text-small">{t(locale, "book.managed", { name: p.managerName })}</span>
      </p>
      <p className="text-small text-ink-muted" data-testid="payee-owner">
        {t(locale, "payee.owner", { name: p.payeeName })}
      </p>
    </div>
  );
}

/** Phones: the selected room's price and Request to book, fixed above the bottom navigation. */
export function PhoneBookingBar({
  locale,
  slug,
  fresh,
}: {
  locale: Locale;
  slug: string;
  fresh: boolean;
}) {
  const { rooms, selected } = useSelection();
  const picked = rooms[selected];
  if (!picked) return null;
  // The bar never offers a full room: with every room full it shows only that there are no beds.
  const r = fresh && picked.available_beds === 0 ? undefined : picked;
  const canBook = !!r && fresh && (r.available_beds ?? 0) > 0;
  const noBeds = fresh && rooms.every((x) => !x.available_beds); // derived from the API's counts
  return (
    <div
      aria-label={t(locale, "book.bar")}
      role="region"
      className="fixed inset-x-0 bottom-[3.5rem] z-20 flex items-center justify-between gap-3 border-t border-line bg-surface px-4 py-2 md:bottom-0 lg:hidden print:hidden"
    >
      <span className="flex max-w-[45%] shrink-0 flex-col">
        {r && (
          <>
            <b className="truncate tabular-nums">
              {t(locale, "book.perMonth", { price: formatPaise(r.rent_paise) })}
            </b>
            {/* One line (two with the price); the full text is the tooltip and the cost box below the page. */}
            <span className="truncate text-small text-ink-muted" title={roomTypeText(locale, r)}>
              {roomTypeText(locale, r)}
            </span>
          </>
        )}
        {noBeds && (
          <span className="text-small font-semibold">{t(locale, "listing.noBedsNow")}</span>
        )}
      </span>
      <Link
        href={
          canBook && r
            ? `/listing/${slug}/request?type=book&room=${roomKey(r)}`
            : `/listing/${slug}/request?type=visit`
        }
        className="flex min-h-11 min-w-0 items-center justify-center rounded-chip bg-ink px-4 py-1 text-center font-semibold leading-snug text-surface no-underline hover:text-surface"
      >
        {canBook ? t(locale, "requestToBook") : t(locale, "scheduleVisit")}
      </Link>
    </div>
  );
}
