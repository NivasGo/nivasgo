import { describe, expect, it, vi } from "vitest";
import {
  addDays,
  dateText,
  istToday,
  monthGrid,
  monthStart,
  monthTitle,
  moveInQuickPicks,
  weekdayNames,
} from "../src/date-core";

describe("date picker helpers", () => {
  it("counts days in India, not UTC", () => {
    // 20:00 UTC on 7 Dec is already 8 Dec in India.
    expect(istToday(0, new Date("2026-12-07T20:00:00Z"))).toBe("2026-12-08");
    expect(istToday(1, new Date("2026-12-07T20:00:00Z"))).toBe("2026-12-09");
  });

  it("adds days across months and years", () => {
    expect(addDays("2026-12-30", 3)).toBe("2027-01-02");
    expect(addDays("2027-03-01", -1)).toBe("2027-02-28");
  });

  it("shows the written and the numeric Indian date", () => {
    vi.useFakeTimers({ toFake: ["Date"] }); // "this year" drops the year in the written date
    vi.setSystemTime(new Date("2026-12-15T12:00:00+05:30"));
    try {
      expect(dateText("en", "2026-12-02")).toBe("Wed, 2 Dec · 02/12/2026");
    } finally {
      vi.useRealTimers();
    }
  });

  it("moves between months", () => {
    expect(monthStart("2026-12-08")).toBe("2026-12-01");
    expect(monthStart("2026-12-08", 1)).toBe("2027-01-01");
    expect(monthStart("2026-01-15", -1)).toBe("2025-12-01");
    expect(monthTitle("en", "2026-12-01")).toBe("December 2026");
  });

  it("lays a month out Monday first", () => {
    const weeks = monthGrid("2026-12-01"); // 1 Dec 2026 is a Tuesday
    expect(weeks[0]).toEqual([
      null,
      "2026-12-01",
      "2026-12-02",
      "2026-12-03",
      "2026-12-04",
      "2026-12-05",
      "2026-12-06",
    ]);
    expect(weeks.flat().filter(Boolean)).toHaveLength(31);
    expect(weeks.every((w) => w.length === 7)).toBe(true);
    expect(monthGrid("2027-02-01").flat().filter(Boolean)).toHaveLength(28);
  });
});

describe("Telugu screens", () => {
  const english =
    /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec|Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*\b/;
  it("show no English month or weekday names", () => {
    expect(weekdayNames("en")).toEqual(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]);
    for (const w of weekdayNames("te")) expect(w).not.toMatch(english);
    // A 360 dp phone: Telugu's narrow names (the short "మంగళ" broke mid-word there); wider phones keep the short ones.
    expect(weekdayNames("te", 360)).toEqual(["సో", "మ", "బు", "గు", "శు", "శ", "ఆ"]);
    expect(weekdayNames("te", 411)[1]).toBe("మంగళ");
    expect(weekdayNames("en", 360)).toEqual(weekdayNames("en"));
    expect(weekdayNames("hi", 360)).toEqual(weekdayNames("hi"));
    for (let m = 1; m <= 12; m++) {
      const first = `2026-${String(m).padStart(2, "0")}-01`;
      expect(monthTitle("te", first)).not.toMatch(english);
      expect(dateText("te", `2026-${String(m).padStart(2, "0")}-15`)).not.toMatch(english);
    }
  });
});

describe("move-in quick picks", () => {
  it("ends this week, next week and this month", () => {
    // Wed 2 Dec 2026.
    expect(moveInQuickPicks("2026-12-02")).toEqual([
      ["date.thisWeek", "2026-12-06"],
      ["date.nextWeek", "2026-12-13"],
      ["date.thisMonth", "2026-12-31"],
    ]);
  });
  it("keeps Sunday as this week and This month when the month ends within next week", () => {
    expect(moveInQuickPicks("2026-12-27")).toEqual([
      ["date.thisWeek", "2026-12-27"],
      ["date.nextWeek", "2027-01-03"],
      ["date.thisMonth", "2026-12-31"],
    ]);
  });
  it("leaves out This month only when it is the same day as This week", () => {
    // Mon 25 May 2026: this week ends Sun 31 May, the last day of the month.
    expect(moveInQuickPicks("2026-05-25")).toEqual([
      ["date.thisWeek", "2026-05-31"],
      ["date.nextWeek", "2026-06-07"],
    ]);
  });
});
