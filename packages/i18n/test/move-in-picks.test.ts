import { describe, expect, it } from "vitest";
import { istToday, moveInQuickPicks } from "../src";

describe("moveInQuickPicks", () => {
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
  it("counts days in India, not UTC", () => {
    expect(istToday(0, new Date("2026-12-07T20:00:00Z"))).toBe("2026-12-08");
  });
});
