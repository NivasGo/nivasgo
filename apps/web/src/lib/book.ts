import { formatPaise, t, type Locale, type MessageKey } from "@nivasgo/i18n";

/** Helpers for the Income & expenses pages (the money book, docs/adr/0032). */

/** Today as an IST calendar day, "2026-12-05". */
export function todayIst(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
}

/** "5 Dec 2026" for an ISO date (an IST calendar day). */
export function dayText(locale: Locale, iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Intl.DateTimeFormat(locale === "te" ? "te-IN" : "en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  }).format(new Date(`${iso.slice(0, 10)}T12:00:00+05:30`));
}

/** "Sat, 5 Dec" for an ISO date. */
export function shortDay(locale: Locale, iso: string): string {
  return new Intl.DateTimeFormat(locale === "te" ? "te-IN" : "en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "Asia/Kolkata",
  }).format(new Date(`${iso.slice(0, 10)}T12:00:00+05:30`));
}

export type Period = "today" | "month" | "last" | "range";

/** The dates a period covers (IST): today, this month so far, last month, or a typed range. */
export function periodRange(
  period: string | undefined,
  from?: string,
  to?: string,
): { period: Period; start: string; end: string } {
  const today = todayIst();
  const iso = /^\d{4}-\d{2}-\d{2}$/;
  if (period === "range" && from && to && iso.test(from) && iso.test(to) && from <= to) {
    return { period: "range", start: from, end: to };
  }
  if (period === "today") return { period: "today", start: today, end: today };
  if (period === "last") {
    const [y, m] = today.split("-").map(Number) as [number, number];
    const first = new Date(Date.UTC(m === 1 ? y - 1 : y, m === 1 ? 11 : m - 2, 1));
    const last = new Date(Date.UTC(y, m - 1, 0));
    return {
      period: "last",
      start: first.toISOString().slice(0, 10),
      end: last.toISOString().slice(0, 10),
    };
  }
  return { period: "month", start: `${today.slice(0, 8)}01`, end: today };
}

/** A category or ledger source in the reader's language; an owner's own category as typed. */
export function categoryText(
  locale: Locale,
  key: string | null | undefined,
  name: string | null | undefined,
): string {
  if (name) return name;
  return t(locale, `book.cat.${key ?? "other_out"}` as MessageKey);
}

export function methodText(locale: Locale, method: string): string {
  const known = ["upi", "cash", "bank", "card", "netbanking", "wallet", "other"];
  return t(locale, `method.${known.includes(method) ? method : "other"}` as MessageKey);
}

/** "₹2,450" for money in; "−₹2,450" shown for money out is done by the caller with the direction. */
export const money = formatPaise;

/** The cash count's difference in words: matches / ₹50 short / ₹50 extra. */
export function differenceText(locale: Locale, paise: number): string {
  if (paise === 0) return t(locale, "book.diff.zero");
  return t(locale, paise < 0 ? "book.diff.short" : "book.diff.over", {
    amount: formatPaise(Math.abs(paise)),
  });
}

/** Rupees typed in a form → integer paise (never floats); null when not a valid amount. */
export function rupeesToPaise(text: string, allowNegative = false): number | null {
  const m = /^(-)?(\d{1,9})(?:\.(\d{1,2}))?$/.exec(text.replace(/[,\s₹]/g, ""));
  if (!m || (m[1] && !allowNegative)) return null;
  const paise = Number(m[2]) * 100 + Number((m[3] ?? "").padEnd(2, "0"));
  return m[1] ? -paise : paise;
}
