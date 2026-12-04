import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { REFUND_DAYS_TEXT, locales, t } from "../src";

// Refund timing is written in ONE place (REFUND_DAYS_TEXT in src/index.ts). Legal pages, screens, help articles
// and message templates say {refundDays}. This fails on any other wording of a day count or "working days" in
// the strings, the help articles, the web/admin/mobile sources and the API (message templates).

const ROOT = join(__dirname, "..", "..", "..");
const SCAN = [
  "packages/i18n/src",
  "apps/web/src",
  "apps/admin/src",
  "apps/mobile/app",
  "apps/mobile/src",
  "apps/api/app",
];
const EXT = /\.(ts|tsx|mdx|md|py)$/;
const SKIP = /node_modules|\.next|__pycache__/;

// A day range ("3–7", "5 to 7", "5 నుంచి 7") followed by days, or any "working/business days" wording.
const TIMING = [
  /\d+\s*(?:–|-|to|నుంచి|నుండి)\s*\d+\s*(?:working|business|bank|పని|कार्य)?\s*(?:days|దినాలు|రోజులు|रोज़|दिवस)/i,
  /(?:working|business)\s+days?/i,
  /పని\s*దినా/,
  /कार्य\s*दिवस/,
];

function files(dir: string): string[] {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return [];
  }
  return entries.flatMap((name) => {
    const path = join(dir, name);
    if (SKIP.test(path)) return [];
    return statSync(path).isDirectory() ? files(path) : EXT.test(name) ? [path] : [];
  });
}

describe("refund timing", () => {
  it("is written only in REFUND_DAYS_TEXT", () => {
    const definition = join(ROOT, "packages/i18n/src/index.ts");
    const found: string[] = [];
    for (const file of SCAN.flatMap((d) => files(join(ROOT, d)))) {
      if (file === definition) continue;
      readFileSync(file, "utf8")
        .split("\n")
        .forEach((line, i) => {
          if (TIMING.some((re) => re.test(line)))
            found.push(`${relative(ROOT, file)}:${i + 1}: ${line.trim().slice(0, 100)}`);
        });
    }
    expect(found).toEqual([]);
  });

  it("fills {refundDays} in every language", () => {
    for (const locale of locales) {
      expect(t(locale, "bookings.refunding", { amount: "₹500" })).toContain(
        REFUND_DAYS_TEXT[locale],
      );
      expect(t(locale, "legal.refunds.s3.p")).not.toContain("{refundDays}");
    }
    expect(REFUND_DAYS_TEXT.en).toBe("5–7 working days");
  });
});
