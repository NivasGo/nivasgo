import { describe, expect, it } from "vitest";
import { categoryText, differenceText, istDay, signed } from "../src/book";

describe("income & expenses helpers", () => {
  it("count days in IST", () => {
    // 20:00 UTC on 4 Dec is already 5 Dec in India.
    const now = new Date("2026-12-04T20:00:00Z");
    expect(istDay(0, now)).toBe("2026-12-05");
    expect(istDay(1, now)).toBe("2026-12-04");
  });
  it("name categories in the reader's language, owner's own as typed", () => {
    expect(categoryText("en", "groceries", null)).toBe("Groceries / mess");
    expect(categoryText("te", "groceries", null)).not.toBe("book.cat.groceries");
    expect(categoryText("en", null, "Pest control")).toBe("Pest control");
  });
  it("sign amounts and describe the cash difference", () => {
    expect(signed("in", 245000)).toBe("+₹2,450");
    expect(signed("out", 245000)).toBe("−₹2,450");
    expect(differenceText("en", 0)).toBe("Matches the book");
    expect(differenceText("en", -20000)).toBe("₹200 short");
    expect(differenceText("en", 5000)).toBe("₹50 extra");
  });
});
