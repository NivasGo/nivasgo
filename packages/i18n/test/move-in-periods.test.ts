import { describe, expect, it } from "vitest";
import {
  formatDate,
  isMoveInPeriod,
  moveInLabel,
  moveInPeriodRange,
  moveInSearchDate,
  searchSummaryLine,
} from "../src";

describe("move-in periods", () => {
  it("gives the days left in this week, next week and this month (IST calendar days)", () => {
    // Wed 2 Dec 2026
    expect(moveInPeriodRange("this-week", "2026-12-02")).toEqual({
      start: "2026-12-02",
      end: "2026-12-06",
    });
    expect(moveInPeriodRange("next-week", "2026-12-02")).toEqual({
      start: "2026-12-07",
      end: "2026-12-13",
    });
    expect(moveInPeriodRange("this-month", "2026-12-02")).toEqual({
      start: "2026-12-02",
      end: "2026-12-31",
    });
  });

  it("works on a Sunday, on the last day of a month and across a year", () => {
    expect(moveInPeriodRange("this-week", "2026-12-27")).toEqual({
      start: "2026-12-27",
      end: "2026-12-27",
    });
    expect(moveInPeriodRange("next-week", "2026-12-27")).toEqual({
      start: "2026-12-28",
      end: "2027-01-03",
    });
    expect(moveInPeriodRange("this-month", "2026-12-31")).toEqual({
      start: "2026-12-31",
      end: "2026-12-31",
    });
    expect(moveInPeriodRange("next-week", "2026-12-30")).toEqual({
      start: "2027-01-04",
      end: "2027-01-10",
    });
    expect(moveInPeriodRange("this-month", "2028-02-01").end).toBe("2028-02-29");
  });

  it("searches by a period's last day and leaves a day alone", () => {
    expect(moveInSearchDate("next-week", "2026-12-30")).toBe("2027-01-10");
    expect(moveInSearchDate("2027-01-15", "2026-12-30")).toBe("2027-01-15");
    expect(isMoveInPeriod("2027-01-15")).toBe(false);
    expect(isMoveInPeriod(undefined)).toBe(false);
  });

  it("reads as the period, or as the day", () => {
    const now = new Date("2026-12-30T06:00:00Z");
    expect(moveInLabel("en", "this-week", now)).toBe("This week");
    expect(moveInLabel("te", "next-week", now)).toBe("వచ్చే వారం");
    expect(moveInLabel("en", "2026-12-31", now)).toBe("Thu, 31 Dec");
    expect(moveInLabel("en", "2027-01-10", now)).toBe("Sun, 10 Jan 2027");
    expect(searchSummaryLine("en", { place: "Madhapur", moveIn: "this-month" })).toBe(
      "Madhapur · This month",
    );
  });
});

describe("formatDate in another year", () => {
  const now = new Date("2026-12-30T06:00:00Z");
  const next = new Date("2027-01-10T06:00:00Z");

  it("adds the year with no comma before it, in every language", () => {
    expect(formatDate("en", next, now)).toBe("Sun, 10 Jan 2027");
    for (const locale of ["te", "hi"] as const) {
      const text = formatDate(locale, next, now);
      expect(text).toContain(" 2027");
      expect(text).not.toMatch(/,\s*2027/);
      expect(text.replace(" 2027", "")).toBe(formatDate(locale, next, next));
    }
  });

  it("decides the year in India", () => {
    // 31 Dec 2026 20:00 UTC is already 1 Jan 2027 in India.
    expect(formatDate("en", new Date("2026-12-31T20:00:00Z"), now)).toBe("Fri, 1 Jan 2027");
  });
});
