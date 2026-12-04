import "server-only";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { REFUND_DAYS_TEXT, type Locale, type MessageKey } from "@nivasgo/i18n";
import type { IconName } from "@/components/icons";

/**
 * The help centre (section 3a): topics per audience, each with three articles. Article bodies are Markdown in
 * src/content/help/<locale>/<slug>.mdx (Telugu falls back to English if missing); titles and one-line
 * summaries are i18n strings (help.a.<slug>.title / .summary), so they are in REVIEW-te.md.
 * next.config.ts traces the content folder into the standalone server.
 */
export type Audience = "tenant" | "owner";
export type Topic = { id: string; audience: Audience; icon: IconName; articles: string[] };

export const HELP_TOPICS: Topic[] = [
  {
    id: "bookings",
    audience: "tenant",
    icon: "calendar",
    articles: ["schedule-a-visit", "request-to-book", "cancel-a-request"],
  },
  {
    id: "payments",
    audience: "tenant",
    icon: "wallet",
    articles: ["booking-amount", "pay-rent", "refunds"],
  },
  {
    id: "safety",
    audience: "tenant",
    icon: "shield",
    articles: ["how-we-verify", "visit-safely", "report-a-problem"],
  },
  {
    id: "account",
    audience: "tenant",
    icon: "warden",
    articles: ["log-in", "your-data", "change-language"],
  },
  {
    id: "listing",
    audience: "owner",
    icon: "office",
    articles: ["list-your-property", "get-verified", "listing-photos"],
  },
  {
    id: "rooms",
    audience: "owner",
    icon: "pg",
    articles: ["rooms-and-beds", "update-availability", "bed-statuses"],
  },
  {
    id: "rent",
    audience: "owner",
    icon: "door",
    articles: ["move-in-a-resident", "collect-rent", "move-out-and-deposit"],
  },
  {
    id: "payouts",
    audience: "owner",
    icon: "bolt",
    articles: ["how-payouts-work", "platform-fee", "payout-timing"],
  },
];

/** "Popular questions" on the help home. */
export const POPULAR = [
  "schedule-a-visit",
  "booking-amount",
  "refunds",
  "how-we-verify",
  "list-your-property",
  "platform-fee",
];

export const ARTICLES = HELP_TOPICS.flatMap((t) => t.articles);

export function topicOf(slug: string): Topic | undefined {
  return HELP_TOPICS.find((t) => t.articles.includes(slug));
}

export const titleKey = (slug: string) => `help.a.${slug}.title` as MessageKey;
export const summaryKey = (slug: string) => `help.a.${slug}.summary` as MessageKey;
export const topicKey = (id: string) => `help.topic.${id}` as MessageKey;

const ROOT = join(process.cwd(), "src", "content", "help");

/** The article's Markdown in the visitor's language (Hindi and missing Telugu fall back to English). */
export async function articleSource(locale: Locale, slug: string): Promise<string | null> {
  if (!ARTICLES.includes(slug)) return null; // never a path from the URL that is not a known article
  for (const lang of locale === "te" ? ["te", "en"] : ["en"]) {
    try {
      const text = await readFile(join(ROOT, lang, `${slug}.mdx`), "utf8");
      return text.replaceAll("{refundDays}", REFUND_DAYS_TEXT[lang as Locale]);
    } catch {
      // fall through to English
    }
  }
  return null;
}
