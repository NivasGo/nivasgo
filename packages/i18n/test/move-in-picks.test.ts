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
  it("keeps Sunday as this week and leaves out a month that ends within next week", () => {
    expect(moveInQuickPicks("2026-12-27")).toEqual([
      ["date.thisWeek", "2026-12-27"],
      ["date.nextWeek", "2027-01-03"],
    ]);
  });
  it("counts days in India, not UTC", () => {
    expect(istToday(0, new Date("2026-12-07T20:00:00Z"))).toBe("2026-12-08");
  });
});
