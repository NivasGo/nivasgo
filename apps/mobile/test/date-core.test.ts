import { describe, expect, it } from "vitest";
import { addDays, dateText, istToday, monthGrid, monthStart, monthTitle } from "../src/date-core";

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
    expect(dateText("2026-12-02")).toBe("Wed, 2 Dec · 02/12/2026");
  });

  it("moves between months", () => {
    expect(monthStart("2026-12-08")).toBe("2026-12-01");
    expect(monthStart("2026-12-08", 1)).toBe("2027-01-01");
    expect(monthStart("2026-01-15", -1)).toBe("2025-12-01");
    expect(monthTitle("2026-12-01")).toBe("December 2026");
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
