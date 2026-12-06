import { describe, expect, it } from "vitest";
import { istDayKey } from "../src";

// The food menu's "Today" follows India's date (walk follow-up 8), not the server's or browser's time zone.
describe("istDayKey", () => {
  it("is India's weekday on both sides of midnight IST", () => {
    // Tue 1 Dec 2026, 18:29 UTC = 23:59 IST (still Tuesday); 18:30 UTC = 00:00 IST Wednesday.
    expect(istDayKey(new Date("2026-12-01T18:29:00Z"))).toBe("tue");
    expect(istDayKey(new Date("2026-12-01T18:30:00Z"))).toBe("wed");
    // 23:00 UTC on Wednesday is already Thursday in India.
    expect(istDayKey(new Date("2026-12-02T23:00:00Z"))).toBe("thu");
  });
});
