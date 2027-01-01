import { en, type MessageKey } from "./en";
import { hi } from "./hi";
import { reviewedTe, te } from "./te";

export { en, te, hi, reviewedTe, type MessageKey };
export { COMPANY, GRIEVANCE_OFFICER, indiaYear } from "./company";

/** English, Telugu and Hindi are complete (Hindi strings are drafts: REVIEW-hi.md). */
export const locales = ["en", "te", "hi"] as const;
export type Locale = (typeof locales)[number];

/**
 * How long a refund takes to show in the account. The ONLY place this is written: legal pages, screens, help
 * articles and message templates say {refundDays} and get it from here (test/refund-days.test.ts fails on any
 * other wording). Change it here only.
 */
export const REFUND_DAYS_TEXT: Record<Locale, string> = {
  en: "5–7 working days",
  te: "5–7 పని దినాలు",
  hi: "5–7 कार्य दिवस",
};
export const defaultLocale: Locale = "en";
export const localeNames: Record<Locale, string> = { en: "English", te: "తెలుగు", hi: "हिन्दी" };

/** The language the API stores and sends messages in (users.language, templates: en / te / hi). */
export type ApiLanguage = "en" | "te" | "hi";
export function apiLanguage(locale: Locale): ApiLanguage {
  return locale;
}

/**
 * The languages a resident can be asked to agree to the privacy notice in (move-in consent, ADR 0022): English,
 * Telugu and Hindi (the Hindi notice is a draft until native and legal review, docs/legal/counsel-review.md). The
 * consent code SMS has no registered Hindi text yet, so it goes in English until it does.
 */
export function noticeLanguage(locale: Locale): "en" | "te" | "hi" {
  return locale;
}

const dictionaries: Record<Locale, Record<MessageKey, string>> = { en, te, hi };

export function isLocale(value: unknown): value is Locale {
  return typeof value === "string" && (locales as readonly string[]).includes(value);
}

/** The count placeholders a "<key>.one" variant answers to ("1 month", never "1 months"). */
const COUNT_PARAMS = ["n", "count", "days", "hours", "months", "minutes"];

/** Translate a key, filling {placeholders}. Falls back to English, never to the raw key. A count of 1 uses the
 *  key's ".one" variant when it has one. */
export function t(
  locale: Locale,
  key: MessageKey,
  params?: Record<string, string | number>,
): string {
  const oneKey = `${key}.one` as MessageKey;
  const single = params && COUNT_PARAMS.some((p) => Number(params[p]) === 1) && oneKey in en;
  const template = (
    dictionaries[locale][single ? oneKey : key] ?? en[single ? oneKey : key]
  ).replaceAll("{refundDays}", REFUND_DAYS_TEXT[locale]);
  if (!params) return template;
  return template.replace(/\{(\w+)\}([\u0C00-\u0C7F]?)/g, (match, name: string, next: string) => {
    if (!(name in params)) return match;
    const value = String(params[name]);
    // "హైదరాబాద్" + "లో" would fuse into a conjunct ("హైదరాబాద్లో"); a zero-width non-joiner keeps the
    // virama visible ("హైదరాబాద్‌లో"), as hand-written strings do ("లాగిన్‌లో").
    return value.endsWith("\u0C4D") && next ? `${value}\u200C${next}` : value + next;
  });
}

/** ₹1,38,500 — Indian digit grouping, no decimals for whole rupees. Money is always integer paise. */
/**
 * Whole rupees for display, Indian grouping: 13850000 -> "₹1,38,500" (docs/design/MONEY-WORDS.md). Paise stay
 * exact in the ledger and the API; a screen rounds to the nearest rupee (50 paise and up round up). Legal documents
 * (invoices, receipts) are rendered by the API with the exact paise.
 */
export function formatPaise(paise: number): string {
  if (!Number.isInteger(paise)) throw new Error("Money must be integer paise");
  const rupees = Math.sign(paise) * Math.round(Math.abs(paise) / 100);
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(rupees);
}

const IST = "Asia/Kolkata";

function intlLocale(locale: Locale): string {
  return `${locale}-IN`;
}

const istYear = (d: Date): string =>
  new Intl.DateTimeFormat("en-IN", { timeZone: IST, year: "numeric" }).format(d);

/** "Wed, 2 Dec" in IST, with the year when it isn't this year: "Sun, 10 Jan 2027". No comma before the year (Intl
 * adds one), so the year is put after the day and month by hand. */
export function formatDate(locale: Locale, d: Date, now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat(intlLocale(locale), {
    timeZone: IST,
    weekday: "short",
    day: "numeric",
    month: "short",
  }).formatToParts(d);
  if (istYear(d) !== istYear(now)) {
    const last = Math.max(
      ...parts.map((p, i) => (p.type === "day" || p.type === "month" ? i : -1)),
    );
    parts.splice(last + 1, 0, { type: "literal", value: ` ${istYear(d)}` });
  }
  return parts.map((p) => p.value).join("");
}

/** "6:00 PM" in IST. */
/** Today's weekday in India (IST) as a menu key, whatever the server's or browser's time zone. */
export function istDayKey(
  now: Date = new Date(),
): "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun" {
  const name = new Intl.DateTimeFormat("en-US", { timeZone: IST, weekday: "short" })
    .format(now)
    .toLowerCase()
    .slice(0, 3);
  const days = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
  return days.find((d) => d === name) ?? "mon";
}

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

/** Days before the move-in from which a bed can be requested when the booking amount can only be paid online (the API's
 * ONLINE_BOOKING_WINDOW_DAYS, ADR 0034 D7). */
export const BOOKING_REQUEST_WINDOW_DAYS = 30;

/** A Request to book's error: "You can request this bed from Sat, 2 Jan" when the move-in is too far away for this
 * owner, else the usual message for the code. `moveInIso` is the requested move-in date (YYYY-MM-DD). */
export function bookingRequestError(locale: Locale, code: string, moveInIso: string): string {
  if (code !== "booking_request_too_early") return errorMessage(locale, code);
  const from = new Date(
    Date.parse(`${moveInIso}T12:00:00+05:30`) - BOOKING_REQUEST_WINDOW_DAYS * 86_400_000,
  );
  return t(locale, "error.booking_request_too_early", { date: formatDate(locale, from) });
}

/** "1 bed available" / "3 beds available" in the locale. */
export function bedsAvailableText(locale: Locale, count: number): string {
  return count === 1 ? t(locale, "bedAvailable") : t(locale, "bedsAvailable", { count });
}

/** Whole IST calendar days between two instants (b after a). */
function istDayDiff(a: Date, b: Date): number {
  const day = (d: Date) =>
    new Intl.DateTimeFormat("en-CA", {
      timeZone: IST,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(d);
  const ms = Date.parse(day(b)) - Date.parse(day(a));
  return Math.round(ms / 86_400_000);
}

/** "Updated today" / "Updated yesterday" / "Updated N days ago" (IST calendar days). */
export function freshnessText(
  locale: Locale,
  updatedAt: string | Date,
  now: Date = new Date(),
): string {
  const days = Math.max(0, istDayDiff(new Date(updatedAt), now));
  if (days === 0) return t(locale, "updatedToday");
  if (days === 1) return t(locale, "updatedYesterday");
  return t(locale, "updatedDaysAgo", { days });
}

/** "600 m" under 1 km, else "1.2 km" (one decimal, Indian locale digits). */
export function formatDistance(locale: Locale, metres: number): string {
  if (metres < 1000)
    return t(locale, "distance.m", { m: Math.max(100, Math.round(metres / 100) * 100) });
  const km = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 1 }).format(metres / 1000);
  return t(locale, "distance.km", { km });
}

/** "15 Dec" (or "15 Dec 2027" when not this year), IST. Dates without time are calendar dates. */
/** NivasGo's online payment rule reasons (migration 077): a preset code, shown in the reader's language. */
export const RULE_REASONS = [
  "owner_asked",
  "gateway_kyc_pending",
  "fraud_review",
  "support_follow_up",
] as const;
export type RuleReason = (typeof RULE_REASONS)[number];

/** A rule's reason as people read it: the preset in their language, then the admin's note (as written). */
export function ruleReason(
  locale: Locale,
  code: string | null | undefined,
  note: string | null | undefined,
): string {
  const preset = (RULE_REASONS as readonly string[]).includes(code ?? "")
    ? t(locale, `ruleReason.${code as RuleReason}`)
    : null;
  return [preset, note?.trim() || null].filter(Boolean).join(" · ");
}

export function formatDayMonth(locale: Locale, d: string | Date, now: Date = new Date()): string {
  const date =
    typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d)
      ? new Date(`${d}T12:00:00+05:30`)
      : new Date(d);
  const sameYear =
    new Intl.DateTimeFormat("en-IN", { timeZone: IST, year: "numeric" }).format(date) ===
    new Intl.DateTimeFormat("en-IN", { timeZone: IST, year: "numeric" }).format(now);
  return new Intl.DateTimeFormat(intlLocale(locale), {
    timeZone: IST,
    day: "numeric",
    month: "short",
    ...(sameYear ? {} : { year: "numeric" }),
  }).format(date);
}

/**
 * Money's "So far this month" when more went out than came in (Srini, 2026-12-07): a plain sentence with the
 * reasons the figures give, never "-₹": "Spent more than received so far: salaries were paid on 1 Dec, ₹16,000
 * rent still to collect". Null when the month is not behind. Reasons only from data: the day salaries went out
 * this month (when any did) and the Pending rent (when there is some).
 */
export function monthBehindText(
  locale: Locale,
  m: { profitPaise: number; salariesPaidOn?: string | null; pendingRentPaise?: number | null },
  now: Date = new Date(),
): string | null {
  if (!(m.profitPaise < 0)) return null;
  const why: string[] = [];
  if (m.salariesPaidOn)
    why.push(
      t(locale, "money.why.salaries", { date: formatDayMonth(locale, m.salariesPaidOn, now) }),
    );
  if (m.pendingRentPaise != null && m.pendingRentPaise > 0)
    why.push(t(locale, "money.why.pendingRent", { amount: formatPaise(m.pendingRentPaise) }));
  const head = t(locale, "money.spentMore");
  return why.length ? `${head}: ${why.join(", ")}` : head;
}

/**
 * A profit figure that may be a loss, for Income & expenses (Srini, owner walk fixes 2026-12-07), in the same words
 * as Money: never "-₹". A loss gives `loss: true`, the amount without a sign and the sentence: "Spent more than
 * received so far" while the period is still running (today, this month, a range ending today or later), "Spent
 * more than received" for a period that has ended. A profit (or zero) gives the amount and no sentence.
 */
export function profitText(
  locale: Locale,
  profitPaise: number,
  running: boolean,
): { amount: string; loss: boolean; sentence: string | null } {
  if (profitPaise < 0)
    return {
      amount: formatPaise(-profitPaise),
      loss: true,
      sentence: t(locale, running ? "money.spentMore" : "book.spentMore"),
    };
  return { amount: formatPaise(profitPaise), loss: false, sentence: null };
}

/**
 * The text of one rent reminder the owner sends from their own WhatsApp (Srini, owner walk fixes 2026-12-07):
 * the resident's first name, the property, "pending rent up to <month>" and the amount, and the pay link only when
 * there is one (online payment on). `period` is "YYYY-MM" (the API's month, IST). Never "dues".
 */
export function rentReminderText(
  locale: Locale,
  r: {
    name: string;
    property: string;
    amountPaise: number;
    period: string;
    payUrl?: string | null;
  },
): string {
  const vars = {
    name: r.name,
    property: r.property,
    month: formatMonthName(locale, r.period),
    amount: formatPaise(r.amountPaise),
  };
  return r.payUrl
    ? t(locale, "remind.textLink", { ...vars, link: r.payUrl })
    : t(locale, "remind.text", vars);
}

/**
 * A wa.me link to an Indian mobile ("+91 90000 10001", "9000010001" or E.164), with the text when given. Opened
 * on the owner's own phone or browser; it never goes through NivasGo's servers.
 */
export function whatsAppUrl(phone: string, text?: string): string {
  const digits = phone.replace(/\D/g, "");
  const number = digits.length === 10 ? `91${digits}` : digits;
  return text
    ? `https://wa.me/${number}?text=${encodeURIComponent(text)}`
    : `https://wa.me/${number}`;
}

/** A WhatsApp share with the text ready and no number: the person picks the chat in their own WhatsApp (invite
 *  links, docs/adr/0036 §7). NivasGo sends nothing. */
export function whatsAppShareUrl(text: string): string {
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}

/** "2 Dec 2026" for an ISO date (or longer ISO string), read as an IST calendar day; "—" when missing. */
export function formatFullDate(locale: Locale, iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Intl.DateTimeFormat(intlLocale(locale), {
    timeZone: IST,
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(new Date(`${iso.slice(0, 10)}T12:00:00+05:30`));
}

/** "Wed, 2 Dec, 6:00 PM" in IST for an ISO timestamp; "—" when missing. The time stays "6:00 PM" in Telugu. */
export function formatDateTime(
  locale: Locale,
  iso: string | null | undefined,
  now: Date = new Date(),
): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return `${formatDate(locale, d, now)}, ${formatTime(d)}`;
}

/** "Nov 2026" from a "YYYY-MM-DD" month start (same en-IN style as formatDayMonth). */
export function formatMonth(locale: Locale, d: string): string {
  return new Intl.DateTimeFormat(intlLocale(locale), {
    timeZone: IST,
    month: "short",
    year: "numeric",
  }).format(new Date(`${d.slice(0, 10)}T12:00:00+05:30`));
}

/** "December" / "డిసెంబర్" from a billing period "YYYY-MM" (or a "YYYY-MM-DD" month start). */
export function formatMonthName(locale: Locale, period: string): string {
  return new Intl.DateTimeFormat(intlLocale(locale), {
    timeZone: IST,
    month: "long",
  }).format(new Date(`${period.slice(0, 7)}-15T12:00:00+05:30`));
}

/** "10:30 PM" from an "HH:MM[:SS]" wall-clock time (already local, no timezone shift). */
export function formatClock(hhmm: string): string {
  const [h = 0, m = 0] = hhmm.split(":").map(Number);
  const suffix = h >= 12 ? "PM" : "AM";
  const hour = h % 12 === 0 ? 12 : h % 12;
  return `${hour}:${String(m).padStart(2, "0")} ${suffix}`;
}

/**
 * "10 AM" / "8:30 PM": like formatClock without ":00", and the space before AM/PM is a no-break space so a time
 * never splits across lines.
 */
export function formatClockShort(hhmm: string): string {
  const [h = 0, m = 0] = hhmm.split(":").map(Number);
  const hour = h % 12 === 0 ? 12 : h % 12;
  const mins = m === 0 ? "" : `:${String(m).padStart(2, "0")}`;
  return `${hour}${mins}\u00a0${h >= 12 ? "PM" : "AM"}`;
}

/** "10 AM–8 PM" (en dash, no spaces, a word joiner after the dash): a time range that stays on one line. */
export function formatClockRange(from: string, until: string): string {
  return `${formatClockShort(from)}\u2013\u2060${formatClockShort(until)}`;
}

/**
 * "+91 90008 29660" from an Indian mobile in E.164 ("+919000829660") or 10 digits. Anything else comes
 * back unchanged (never throws on unexpected input).
 */
export function formatPhone(phone: string): string {
  const digits = phone.replace(/\D/g, "").replace(/^(91|0)(?=\d{10}$)/, "");
  if (!/^\d{10}$/.test(digits)) return phone;
  return `+91 ${digits.slice(0, 5)} ${digits.slice(5)}`;
}

/** Joins words with commas and "&" before the last ("a, b & c"). */
/**
 * A Safe Stay badge reason code (the API's `reasons`) as a sentence: "fire_noc:expired" → "Fire safety NOC ·
 * Expired", "cctv:2_not_working", "police_verification:8_not_verified". One wording for web and the app.
 */
export function badgeReasonText(locale: Locale, reason: string): string {
  const [what = "", why = ""] = reason.split(":");
  const n = Number(why.split("_")[0]);
  const count = Number.isFinite(n) ? n : 0;
  if (what === "cctv") {
    if (why === "never_checked") return t(locale, "oc.comp.why.neverChecked");
    if (why === "check_overdue") return t(locale, "oc.comp.why.overdue");
    return t(locale, "oc.comp.why.notWorking", { count });
  }
  if (what === "police_verification")
    return count === 1
      ? t(locale, "oc.comp.why.policeOne")
      : t(locale, "oc.comp.why.police", { count });
  return `${t(locale, `check.${what}` as MessageKey)} · ${t(locale, `comp.${why}` as MessageKey)}`;
}

/**
 * Which floor(s) a room type is on: "Ground floor", "Floor 1", "Floors 1 and 2" (0 = ground). Shown when two
 * room types read the same but differ in rent, so people can tell them apart.
 */
export function floorText(locale: Locale, floors: number[]): string {
  const sorted = [...new Set(floors)].sort((a, b) => a - b);
  if (sorted.length === 1) {
    const n = sorted[0] ?? 0;
    return n === 0 ? t(locale, "room.floorGround") : t(locale, "room.floorN", { n });
  }
  const names = sorted.map((n) => (n === 0 ? t(locale, "room.groundShort") : String(n)));
  return t(locale, "room.floorsList", { list: listText(locale, names) });
}

export function listText(locale: Locale, items: string[]): string {
  if (items.length <= 1) return items.join("");
  return t(locale, "card.and", {
    a: items.slice(0, -1).join(", "),
    b: items[items.length - 1] ?? "",
  });
}

/** The plan features owners can be shown (docs/adr/0031, migration 045), in screen order. */
export const PLAN_FEATURES = [
  "listing",
  "requests",
  "bed_map",
  "rent_reminders",
  "compliance",
  "online_rent",
  "reports",
  "priority_support",
] as const;
export type PlanFeatureKey = (typeof PLAN_FEATURES)[number];

/** A plan's limits in words, one line each ("Properties: up to 3"; null = no limit). */
export function planLimitLines(
  locale: Locale,
  p: { max_properties: number | null; max_beds: number | null; max_team: number | null },
): string[] {
  return [
    p.max_properties == null
      ? t(locale, "billing.limit.propertiesAny")
      : t(locale, "billing.limit.properties", { n: p.max_properties }),
    p.max_beds == null
      ? t(locale, "billing.limit.bedsAny")
      : t(locale, "billing.limit.beds", { n: p.max_beds }),
    p.max_team == null
      ? t(locale, "billing.limit.teamAny")
      : p.max_team === 0
        ? t(locale, "billing.limit.teamNone")
        : t(locale, "billing.limit.team", { n: p.max_team }),
  ];
}

export const planFeatureText = (locale: Locale, key: PlanFeatureKey) =>
  t(locale, `billing.feature.${key}`);

/** What a task (docs/adr/0032 §3) is called: the typed title, or its starter/system title in the locale. */
export function taskTitle(
  locale: Locale,
  task: { title: string | null; title_key: string | null },
): string {
  if (task.title) return task.title;
  const key = `tasks.title.${task.title_key ?? ""}`;
  return key in en ? t(locale, key as MessageKey) : "";
}

/**
 * The reason line of a task made by NivasGo, from its key and parameters (counts, dates, readable references,
 * room and bed labels; never a name). Empty for typed and starter tasks.
 */
export function taskReason(
  locale: Locale,
  reasonKey: string | null,
  params: Record<string, string | number | null>,
  now: Date = new Date(),
): string {
  const n = Number(params.count ?? 0);
  const str = (k: string) => String(params[k] ?? "");
  switch (reasonKey) {
    case "rent_overdue": {
      const amount = formatPaise(Number(params.amount_paise ?? 0));
      return n === 1
        ? t(locale, "tasks.reason.rent_overdueOne", { amount })
        : t(locale, "tasks.reason.rent_overdue", { count: n, amount });
    }
    case "police_pending":
      return n === 1
        ? t(locale, "tasks.reason.police_pendingOne")
        : t(locale, "tasks.reason.police_pending", { count: n });
    case "hold_expiring": {
      const at = new Date(str("expires_at"));
      return t(locale, "tasks.reason.hold_expiring", {
        booking: str("booking_ref"),
        room: str("room"),
        bed: str("bed"),
        time: `${formatDate(locale, at)}, ${formatTime(at)}`,
      });
    }
    case "licence_expiring": {
      const on = str("expires_on");
      const docKey = `check.${str("doc_type")}`;
      const document = docKey in en ? t(locale, docKey as MessageKey) : str("doc_type");
      const today = new Intl.DateTimeFormat("en-CA", { timeZone: IST }).format(now);
      return t(
        locale,
        on < today ? "tasks.reason.licence_expired" : "tasks.reason.licence_expiring",
        { document, date: formatDayMonth(locale, on, now) },
      );
    }
    case "on_notice":
      return t(locale, "tasks.reason.on_notice", {
        stay: str("stay_ref"),
        room: str("room"),
        bed: str("bed"),
        date: formatDayMonth(locale, str("move_out_on"), now),
      });
    default:
      return "";
  }
}

/**
 * Numeric dates are DD/MM/YYYY everywhere (en-IN), web and app (follow-up 9, 2026-12-06). The API keeps ISO
 * "YYYY-MM-DD"; these helpers convert at the edge. Written dates keep formatDate / formatDayMonth.
 */
export const NUMERIC_DATE_PATTERN = "DD/MM/YYYY";

/** "31/12/2026" for an ISO "2026-12-31" (or a longer ISO string); "" for anything else. */
export function formatNumericDate(iso: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? "");
  return m ? `${m[3]}/${m[2]}/${m[1]}` : "";
}

/**
 * ISO "2026-12-31" from what a person typed: "31/12/2026", "31-12-2026", "31.12.2026", "1/2/2027", or an ISO
 * date pasted as is. Null when it isn't a real calendar date (31/02, month 13) or the year isn't 4 digits.
 */
export function parseNumericDate(text: string): string | null {
  const s = text.trim();
  let d: number, mo: number, y: number;
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  const dmy = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s);
  if (iso) [y, mo, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  else if (dmy) [d, mo, y] = [Number(dmy[1]), Number(dmy[2]), Number(dmy[3])];
  else return null;
  if (y < 1900 || mo < 1 || mo > 12 || d < 1) return null;
  const daysInMonth = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  if (d > daysInMonth) return null;
  return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/**
 * Keeps typing in DD/MM/YYYY shape: digits only, slashes added after the day and the month. A slash the person
 * types after a single-digit day or month pads it ("3/" → "03/"). Pasted ISO dates are converted.
 */
export function maskNumericDate(text: string): string {
  const pasted = /^\s*\d{4}-\d{1,2}-\d{1,2}\s*$/.test(text) ? parseNumericDate(text) : null;
  if (pasted) return formatNumericDate(pasted);
  const parts = text.replace(/[.-]/g, "/").split("/");
  if (parts.length > 1) {
    // Typed separators: pad a one-digit day or month that the person closed with a slash.
    const [day = "", month = "", ...rest] = parts.map((p) => p.replace(/\D/g, ""));
    const dd = day.length === 1 ? `0${day}` : day.slice(0, 2);
    if (parts.length === 2) return month ? `${dd}/${month.slice(0, 2)}` : `${dd}/`;
    const mm = month.length === 1 ? `0${month}` : month.slice(0, 2);
    return `${dd}/${mm}/${rest.join("").slice(0, 4)}`;
  }
  const digits = text.replace(/\D/g, "").slice(0, 8);
  if (digits.length <= 2) return digits;
  if (digits.length <= 4) return `${digits.slice(0, 2)}/${digits.slice(2)}`;
  return `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4)}`;
}

/** Today in India (IST) as "YYYY-MM-DD", `days` from now. */
export function istToday(days = 0, now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: IST }).format(
    new Date(now.getTime() + days * 86_400_000),
  );
}

const plusDays = (iso: string, days: number): string => {
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
};

/** A move-in period chosen in search: kept as a period in the URL and on screen, turned into dates only to search. */
export const MOVE_IN_PERIODS = ["this-week", "next-week", "this-month"] as const;
export type MoveInPeriod = (typeof MOVE_IN_PERIODS)[number];

const PERIOD_KEYS = {
  "this-week": "date.thisWeek",
  "next-week": "date.nextWeek",
  "this-month": "date.thisMonth",
} as const;

export function isMoveInPeriod(value: string | null | undefined): value is MoveInPeriod {
  return (MOVE_IN_PERIODS as readonly string[]).includes(value ?? "");
}

/** The days a period covers from `today` (IST "YYYY-MM-DD"), never before today. Weeks run Monday to Sunday. */
export function moveInPeriodRange(
  period: MoveInPeriod,
  today: string,
): { start: string; end: string } {
  const [y, m, d] = today.split("-").map(Number) as [number, number, number];
  const weekday = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7; // Monday = 0
  const sunday = plusDays(today, 6 - weekday);
  if (period === "this-week") return { start: today, end: sunday };
  if (period === "next-week") return { start: plusDays(sunday, 1), end: plusDays(sunday, 7) };
  return { start: today, end: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) };
}

/** The day to search by for a chosen move-in value: a period's last day (beds available by then), else the day. */
export function moveInSearchDate(value: string, today: string): string {
  return isMoveInPeriod(value) ? moveInPeriodRange(value, today).end : value;
}

/** The quick picks of the search calendar: each value is the period itself. */
export const moveInPeriodPicks = MOVE_IN_PERIODS.map((p) => [PERIOD_KEYS[p], p] as const);

/** A chosen move-in value as people read it: "This week", or the day ("Wed, 2 Dec"). */
export function moveInLabel(locale: Locale, value: string, now: Date = new Date()): string {
  return isMoveInPeriod(value)
    ? t(locale, PERIOD_KEYS[value])
    : formatDate(locale, new Date(`${value}T12:00:00+05:30`), now);
}

/**
 * Move-in quick picks from `today` (an IST "YYYY-MM-DD"), for the search filter and the request form on web and
 * in the app: the last day of this week (Sunday), of next week, and of this month. The filter means "beds
 * available by then", so the end of the period is the broad choice. All three always show (This month may fall
 * before the end of next week); only a pick on the very same day as an earlier one is left out.
 */
export function moveInQuickPicks(
  today: string,
): readonly (readonly ["date.thisWeek" | "date.nextWeek" | "date.thisMonth", string])[] {
  const [y, m, d] = today.split("-").map(Number) as [number, number, number];
  const weekday = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7; // Monday = 0
  const thisWeek = plusDays(today, 6 - weekday);
  const nextWeek = plusDays(thisWeek, 7);
  const monthEnd = plusDays(new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10), -1);
  return [
    ["date.thisWeek", thisWeek],
    ["date.nextWeek", nextWeek],
    ...(monthEnd !== thisWeek && monthEnd !== nextWeek
      ? ([["date.thisMonth", monthEnd]] as const)
      : []),
  ];
}

/**
 * The search form folded into one line: the place, then only the fields that are set ("Madhapur · Girls · Under
 * ₹8,000"); fields left at "Anyone / Any time / Any budget" add nothing, so the line fits one row on a phone. A tap on
 * the line opens the full form with every field.
 */
export function searchSummaryLine(
  locale: Locale,
  s: {
    place: string;
    gender?: string | null;
    moveIn?: string | null;
    rentMinPaise?: number | null;
    rentMaxPaise?: number | null;
  },
): string {
  const min = s.rentMinPaise ?? null;
  const max = s.rentMaxPaise ?? null;
  const budget =
    min != null && max != null
      ? t(locale, "budget.range", { min: formatPaise(min), max: formatPaise(max) })
      : max != null
        ? t(locale, "budget.under", { max: formatPaise(max) })
        : min != null
          ? t(locale, "budget.over", { min: formatPaise(min) })
          : null;
  return [
    s.place,
    s.gender ? t(locale, `audience.${s.gender}` as MessageKey) : null,
    s.moveIn
      ? isMoveInPeriod(s.moveIn)
        ? moveInLabel(locale, s.moveIn)
        : formatDayMonth(locale, s.moveIn)
      : null,
    budget,
  ]
    .filter(Boolean)
    .join(" · ");
}
