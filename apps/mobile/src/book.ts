import { formatDayMonth, formatPaise, t, type Locale, type MessageKey } from "@nivasgo/i18n";

/** Helpers for the Income & expenses screens (the money book, docs/adr/0032). Pure, unit-tested. */

/** An IST calendar day, "2026-12-05"; `daysBack` days before today. */
export function istDay(daysBack = 0, now: Date = new Date()): string {
  const d = new Date(now.getTime() - daysBack * 86_400_000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(d);
}

/** "2 Dec" (or "2 Dec 2025" in another year) for an ISO day. */
export function dayText(locale: Locale, iso: string): string {
  return formatDayMonth(locale, iso.slice(0, 10));
}

/** A built-in category (or a rent-ledger source) in the reader's language; an owner's own as typed. */
export function categoryText(
  locale: Locale,
  key: string | null | undefined,
  name: string | null | undefined,
): string {
  if (name) return name;
  return t(locale, `book.cat.${key ?? "other_out"}` as MessageKey);
}

/** "+₹2,450" for money in, "−₹2,450" for money out. */
export function signed(direction: "in" | "out", paise: number): string {
  return `${direction === "in" ? "+" : "−"}${formatPaise(paise)}`;
}

/** The cash count's difference in words: matches / ₹50 short / ₹50 extra. */
export function differenceText(locale: Locale, paise: number): string {
  if (paise === 0) return t(locale, "book.diff.zero");
  return t(locale, paise < 0 ? "book.diff.short" : "book.diff.over", {
    amount: formatPaise(Math.abs(paise)),
  });
}
