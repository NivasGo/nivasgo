import { formatDate, formatNumericDate, type Locale } from "@nivasgo/i18n";

/**
 * Calendar helpers for the app's date picker (daily-ops follow-ups 2026-12-08). Pure and unit-tested. Days are ISO
 * "YYYY-MM-DD" calendar dates in India (IST); nobody types a date.
 */

/** Today in India, `days` from now ("2026-12-08"). */
export function istToday(days = 0, now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(
    new Date(now.getTime() + days * 86_400_000),
  );
}

/** `iso` plus `days` calendar days. */
export function addDays(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** "Wed, 2 Dec · 02/12/2026": the written day and the numeric date, as everywhere in NivasGo. */
export function dateText(locale: Locale, iso: string): string {
  return `${formatDate(locale, new Date(`${iso}T12:00:00+05:30`))} · ${formatNumericDate(iso)}`;
}

/** The first day of the month `iso` falls in, moved by `months`. */
export function monthStart(iso: string, months = 0): string {
  const [y, m] = iso.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1 + months, 1)).toISOString().slice(0, 10);
}

/** "December 2026" for a month. */
export function monthTitle(locale: Locale, first: string): string {
  return new Intl.DateTimeFormat(`${locale}-IN`, {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${first}T00:00:00Z`));
}

/** Monday-first short weekday names ("Mon" … "Sun"; Telugu names on Telugu screens). */
/**
 * Below this window width a calendar column is narrower than Telugu's longest short name ("మంగళ", about 46 dp at the
 * 14px label), which then broke mid-word on a 360 dp phone (v9 on the Samsung S21); Telugu uses its narrow names
 * there (సో మ బు గు శు శ ఆ). English and Hindi short names fit at 320 dp.
 */
export const TELUGU_SHORT_WEEKDAYS_FROM = 390;

/** Monday-first weekday names for the calendar header; `windowWidth` picks Telugu's narrow names on small phones. */
export function weekdayNames(locale: Locale, windowWidth = Infinity): string[] {
  const narrow = locale === "te" && windowWidth < TELUGU_SHORT_WEEKDAYS_FROM;
  const f = new Intl.DateTimeFormat(`${locale}-IN`, {
    weekday: narrow ? "narrow" : "short",
    timeZone: "UTC",
  });
  // 2024-01-01 was a Monday.
  return Array.from({ length: 7 }, (_, i) => f.format(new Date(Date.UTC(2024, 0, 1 + i))));
}

/** The month as weeks (Monday first) of ISO days, with null for the blanks before the 1st and after the last day. */
export function monthGrid(first: string): (string | null)[][] {
  const [y, m] = first.split("-").map(Number) as [number, number];
  const lead = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7; // Monday = 0
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const cells: (string | null)[] = Array.from({ length: lead }, () => null);
  for (let d = 1; d <= days; d++) cells.push(`${first.slice(0, 8)}${String(d).padStart(2, "0")}`);
  while (cells.length % 7) cells.push(null);
  const weeks: (string | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

/** Move-in quick picks (This week / Next week / This month), shared with the web: see @nivasgo/i18n. */
export { moveInQuickPicks } from "@nivasgo/i18n";
