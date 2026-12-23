import { describe, expect, it } from "vitest";
import { coverHeight, fitsOneLine, linesFor, pagePadding } from "../src/layout-core";

describe("layout from the screen", () => {
  it("pads pages by the width, within limits", () => {
    expect(pagePadding(360)).toBe(15);
    expect(pagePadding(200)).toBe(12);
    expect(pagePadding(1280)).toBe(24);
  });
  it("lowers a card photo on a short window so a whole card fits", () => {
    const card = 360 - 2 * pagePadding(360);
    expect(coverHeight(card, 640)).toBeLessThan((card * 3) / 4);
    expect(coverHeight(card, 640)).toBeGreaterThanOrEqual(card * 0.45);
    // A tall window and a tablet keep a taller photo, never past 4:3.
    expect(coverHeight(card, 900)).toBeGreaterThan(coverHeight(card, 640));
    expect(coverHeight(700, 4000)).toBe(525);
  });
  it("keeps a short name on one line and wraps a long one cleanly", () => {
    expect(fitsOneLine("Sri Sai Hostel", "en", 19, 320)).toBe(true);
    expect(linesFor("Sri Sai Hostel", "en", 19, 320)).toBe(1);
    expect(linesFor("Sri Venkateswara Premium Ladies Hostel and PG", "en", 19, 320)).toBe(3);
  });
  it("the price line fits one line on a 390 phone but may wrap on a very narrow one", () => {
    const line = "₹6,000 per bed / month · Meals included";
    expect(fitsOneLine(line, "en", 15, 390 - 2 * pagePadding(390) - 32)).toBe(true);
    expect(fitsOneLine(line, "en", 15, 240 - 2 * pagePadding(240) - 32)).toBe(false);
  });
});
