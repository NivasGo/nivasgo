import { en, type MessageKey } from "./en";
import { reviewedTe, te } from "./te";

export { en, te, reviewedTe, type MessageKey };

export const locales = ["en", "te"] as const;
export type Locale = (typeof locales)[number];
export const defaultLocale: Locale = "en";
export const localeNames: Record<Locale, string> = { en: "English", te: "తెలుగు" };

const dictionaries: Record<Locale, Record<MessageKey, string>> = { en, te };

export function isLocale(value: unknown): value is Locale {
  return typeof value === "string" && (locales as readonly string[]).includes(value);
}

/** Translate a key, filling {placeholders}. Falls back to English, never to the raw key. */
export function t(
  locale: Locale,
  key: MessageKey,
  params?: Record<string, string | number>,
): string {
  const template = dictionaries[locale][key] ?? en[key];
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in params ? String(params[name]) : match,
  );
}

/** ₹1,38,500 — Indian digit grouping, no decimals for whole rupees. Money is always integer paise. */
export function formatPaise(paise: number): string {
  if (!Number.isInteger(paise)) throw new Error("Money must be integer paise");
  const rupees = paise / 100;
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: paise % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(rupees);
}

const IST = "Asia/Kolkata";

/** "Wed, 2 Dec" in IST. */
export function formatDate(d: Date): string {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: IST,
    weekday: "short",
    day: "numeric",
    month: "short",
  }).format(d);
}

/** "6:00 PM" in IST. */
export function formatTime(d: Date): string {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: IST,
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  })
    .format(d)
    .toUpperCase();
}

/** User-facing text for an API error `code` (falls back to a generic message, never the raw code). */
export function errorMessage(locale: Locale, code: string, retryAfterSeconds?: number): string {
  const key = `error.${code}`;
  if (key in en) return t(locale, key as MessageKey, { seconds: retryAfterSeconds ?? 60 });
  return t(locale, "error.generic");
}
