"use client";

import type { ResidentRow } from "@nivasgo/api-client";
import {
  formatDayMonth,
  formatPaise,
  t,
  whatsAppUrl,
  type Locale,
  type MessageKey,
} from "@nivasgo/i18n";
import Link from "next/link";
import { useState } from "react";
import { Icon } from "@/components/icons";
import { RemindButton } from "@/components/owner/RemindButton";
import { StatusPill } from "@/components/owner/ui";

function PolicePill({ locale, status }: { locale: Locale; status: string }) {
  return (
    <StatusPill
      tone={status === "rejected" ? "issue" : status === "submitted" ? "pending" : "neutral"}
    >
      {t(locale, `police.${status}` as MessageKey)}
    </StatusPill>
  );
}

/** Consent not given yet (moved in without a code or a paper form): the reason says what to do. */
function ConsentPill({ locale, r }: { locale: Locale; r: ResidentRow }) {
  if (r.consent_method !== "pending") return null;
  return <StatusPill tone="pending">{t(locale, "oc.res.consentPendingPill")}</StatusPill>;
}

/** Lower case, no spaces or dashes: "A-101 b" and "a101B" match each other. */
const squash = (s: string) => s.toLowerCase().replace(/[\s-]/g, "");

/**
 * True when the resident matches what was typed: part of the name, the room and bed ("A101", "101 B"), or at
 * least 3 digits of the phone number (with or without +91 and spaces).
 */
export function residentMatches(r: ResidentRow, query: string): boolean {
  const q = query.trim();
  if (!q) return true;
  if (r.full_name.toLowerCase().includes(q.toLowerCase())) return true;
  const room = squash(`${r.room_label}${r.bed_label}`);
  if (squash(q) && room.includes(squash(q))) return true;
  const digits = q.replace(/\D/g, "");
  return digits.length >= 3 && r.phone.replace(/\D/g, "").includes(digits);
}

const action =
  "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-chip border border-line-input bg-surface px-3 text-small text-ink no-underline hover:bg-surface-subtle";

/**
 * Call, WhatsApp and Record rent for one resident (Srini, 2026-12-07). While they owe rent, WhatsApp is "Remind":
 * a pre-written reminder on wa.me (RemindButton; owner walk fixes 2026-12-07). Owners and wardens only (this page needs
 * residents.read; staff never reach it). Record rent opens Payments with the resident chosen; it shows only while
 * they have Pending rent and live here, as the form lists only residents who owe.
 */
function Actions({ r, locale, row }: { r: ResidentRow; locale: Locale; row?: boolean }) {
  const digits = r.phone.replace(/\D/g, "");
  const owes = !r.move_out_date && r.pending_rent_paise > 0;
  return (
    <div className={`flex gap-2 ${row ? "flex-nowrap whitespace-nowrap" : "flex-wrap"}`}>
      <a href={`tel:+${digits}`} className={action}>
        <Icon name="phone" size={18} className="shrink-0" />
        {t(locale, "oc.res.call")}
      </a>
      {owes ? (
        <RemindButton
          stayId={r.stay_id}
          label={t(locale, "oc.res.remind")}
          ariaLabel={`${t(locale, "oc.res.remind")} · ${r.full_name}`}
          locale={locale}
          className={action}
        />
      ) : (
        <a href={whatsAppUrl(r.phone)} target="_blank" rel="noreferrer" className={action}>
          {t(locale, "oc.res.whatsapp")}
        </a>
      )}
      {owes && (
        <Link href={`/owner/payments?stay=${r.stay_id}#record`} className={action}>
          <Icon name="rupee" size={18} className="shrink-0" />
          {t(locale, "today.short.recordRent")}
        </Link>
      )}
    </div>
  );
}

/**
 * The residents list with search at the top (Srini, 2026-12-07): by name, room or phone, filtered here in the
 * browser over the residents already loaded (up to 100 a page), so nothing typed (a phone number) goes into a
 * URL or a server log. Phones: one card per resident; from 768 a table. Each has Call, WhatsApp and Record rent.
 */
export function ResidentList({
  locale,
  rows,
  state,
  selected,
}: {
  locale: Locale;
  rows: ResidentRow[];
  state: "current" | "past";
  selected?: string;
}) {
  const [query, setQuery] = useState("");
  const shown = rows.filter((r) => residentMatches(r, query));
  const open = (r: ResidentRow) => `/owner/residents?state=${state}&stay=${r.stay_id}`;
  return (
    <div className="flex flex-col gap-3">
      <label className="relative flex items-center">
        <span className="sr-only">{t(locale, "oc.res.search")}</span>
        <Icon
          name="search"
          size={20}
          className="pointer-events-none absolute left-3 shrink-0 text-ink-muted"
        />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t(locale, "oc.res.search")}
          autoComplete="off"
          className="h-11 w-full rounded-control border border-line-input bg-surface pl-10 pr-3"
        />
      </label>
      {shown.length === 0 ? (
        <p role="status" className="text-ink-muted">
          {t(locale, "oc.res.noMatch")}
        </p>
      ) : (
        <>
          {/* Phones: one card per resident, so Pending rent is never cut off (table from md up). */}
          <ul className="flex flex-col gap-2 md:hidden">
            {shown.map((r) => (
              <li
                key={r.stay_id}
                className={`flex flex-col gap-3 rounded-photo p-4 ${
                  r.stay_id === selected ? "bg-accent-tint" : "bg-surface-subtle"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <Link
                    href={open(r)}
                    className="flex min-h-11 min-w-0 items-center break-words font-semibold"
                  >
                    {r.full_name}
                  </Link>
                  <span className="shrink-0 pt-2.5 text-small text-ink-muted">
                    {t(locale, "oc.room", { label: `${r.room_label} ${r.bed_label}` })}
                  </span>
                </div>
                <dl className="grid grid-cols-3 gap-2 text-small">
                  <div className="flex flex-col">
                    <dt className="text-ink-muted">{t(locale, "oc.col.rent")}</dt>
                    <dd className="text-value font-semibold tabular-nums">
                      {formatPaise(r.rent_paise)}
                    </dd>
                  </div>
                  <div className="flex flex-col">
                    <dt className="text-ink-muted">{t(locale, "pendingRent")}</dt>
                    <dd
                      className={`text-value font-semibold tabular-nums ${r.pending_rent_paise > 0 ? "text-danger" : ""}`}
                    >
                      {formatPaise(Math.max(0, r.pending_rent_paise))}
                    </dd>
                  </div>
                  <div className="flex flex-col">
                    <dt className="text-ink-muted">{t(locale, "oc.col.deposit")}</dt>
                    <dd className="text-value font-semibold tabular-nums">
                      {formatPaise(r.deposit_held_paise)}
                    </dd>
                  </div>
                </dl>
                <div className="flex flex-wrap items-center gap-2 text-small text-ink-muted">
                  <span>
                    {t(locale, "moveIn")} {formatDayMonth(locale, r.move_in_date)}
                    {r.move_out_date
                      ? ` · ${t(locale, "oc.set.movedOut", { date: formatDayMonth(locale, r.move_out_date) })}`
                      : ""}
                  </span>
                  <PolicePill locale={locale} status={r.police_verification} />
                  <ConsentPill locale={locale} r={r} />
                </div>
                <Actions r={r} locale={locale} />
              </li>
            ))}
          </ul>
          <div className="hidden overflow-x-auto md:block">
            <table className="data-table min-w-[60rem]">
              <thead>
                <tr className="bg-surface-subtle text-left text-small text-ink-muted">
                  {(
                    [
                      "oc.col.roomBed",
                      "oc.col.name",
                      "oc.col.rent",
                      "pendingRent",
                      "oc.col.deposit",
                      "moveIn",
                      "oc.col.police",
                      "oc.res.actions",
                    ] as MessageKey[]
                  ).map((k) => (
                    <th
                      key={k}
                      scope="col"
                      className={
                        ["oc.col.rent", "pendingRent", "oc.col.deposit"].includes(k) ? "num" : ""
                      }
                    >
                      {t(locale, k)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.stay_id} className={r.stay_id === selected ? "bg-surface-subtle" : ""}>
                    <td>
                      {r.room_label} {r.bed_label}
                    </td>
                    <td className="whitespace-nowrap">
                      <Link href={open(r)}>{r.full_name}</Link>
                      {r.consent_method === "pending" && (
                        <div>
                          <ConsentPill locale={locale} r={r} />
                        </div>
                      )}
                    </td>
                    <td className="num">{formatPaise(r.rent_paise)}</td>
                    <td
                      className={`num ${r.pending_rent_paise > 0 ? "font-semibold text-danger" : ""}`}
                    >
                      {formatPaise(Math.max(0, r.pending_rent_paise))}
                    </td>
                    <td className="num">{formatPaise(r.deposit_held_paise)}</td>
                    <td>{formatDayMonth(locale, r.move_in_date)}</td>
                    <td>
                      <PolicePill locale={locale} status={r.police_verification} />
                    </td>
                    <td>
                      <Actions r={r} locale={locale} row />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
