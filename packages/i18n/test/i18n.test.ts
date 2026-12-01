import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { en, formatDate, formatPaise, formatTime, t, te } from "../src";
import { renderReviewFile } from "../scripts/review-file";

describe("wording table (docs/design/README.md)", () => {
  it("uses the mandatory English words", () => {
    expect(en.available).toBe("Available");
    expect(en.scheduleVisit).toBe("Schedule visit");
    expect(en.requestToBook).toBe("Request to book");
    expect(en.bookingAmount).toBe("Booking amount");
    expect(en.moveIn).toBe("Move-in");
    expect(en.moveOut).toBe("Move-out");
    expect(en.pendingRent).toBe("Pending rent");
    expect(en.payments).toBe("Payments");
    expect(en.bookingsAndVisits).toBe("Bookings & visits");
    expect(te.moveIn).toBe("చేరిక");
    expect(te.moveOut).toBe("వెళ్లిపోవడం");
  });

  it("never uses the banned words", () => {
    const banned = [
      /\bfree\b/i,
      /\btour\b/i,
      /visit first/i,
      /request visit/i,
      /book now/i,
      /book a bed/i,
      /\btoken\b/i,
      /\bcheck-?ins?\b/i,
      /\bcheck-?outs?\b/i,
      /\bdues\b/i,
      /my requests/i,
      /\bmoney\b/i,
    ];
    for (const [key, value] of Object.entries(en)) {
      for (const re of banned) expect(value, `${key}: "${value}"`).not.toMatch(re);
    }
  });

  it("has Telugu for every English key", () => {
    expect(Object.keys(te).sort()).toEqual(Object.keys(en).sort());
    for (const [key, value] of Object.entries(te)) expect(value.trim(), key).not.toBe("");
  });
});

describe("t()", () => {
  it("fills placeholders in both languages", () => {
    expect(t("en", "bedsAvailable", { count: 3 })).toBe("3 beds available");
    expect(t("te", "bedsAvailable", { count: 3 })).toBe("3 బెడ్లు ఖాళీగా ఉన్నాయి");
  });
});

describe("formats", () => {
  it("uses Indian digit grouping for money in paise", () => {
    expect(formatPaise(13850000)).toBe("₹1,38,500");
    expect(formatPaise(750000)).toBe("₹7,500");
    expect(() => formatPaise(10.5)).toThrow();
  });
  it("formats dates and times in IST", () => {
    const d = new Date("2026-12-02T12:30:00Z"); // 6:00 PM IST
    expect(formatDate(d)).toBe("Wed, 2 Dec");
    expect(formatTime(d)).toBe("6:00 PM");
  });
});

describe("REVIEW-te.md", () => {
  it("is up to date (run: pnpm --filter @nivasgo/i18n review-file)", () => {
    const onDisk = readFileSync(new URL("../REVIEW-te.md", import.meta.url), "utf8");
    expect(onDisk).toBe(renderReviewFile());
  });
});
