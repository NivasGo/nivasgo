import { describe, expect, it } from "vitest";
import {
  coverHeight,
  factColumns,
  fadeEdges,
  fitsOneLine,
  joinPhrases,
  linesFor,
  pagePadding,
  priceFitsOneLine,
} from "../src/layout-core";

describe("layout from the screen", () => {
  it("pads pages by the width, within limits", () => {
    expect(pagePadding(360)).toBe(15);
    expect(pagePadding(200)).toBe(12);
    expect(pagePadding(1280)).toBe(24);
  });
  it("keeps a card photo 4:3, or 16:10 on a short window, never a strip", () => {
    const card = 360 - 2 * pagePadding(360);
    expect(coverHeight(card, 640)).toBe(Math.round(card * 0.625));
    expect(coverHeight(card, 900)).toBe(Math.round(card * 0.75));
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

describe("price line", () => {
  it("fits one line at 360 with the note in small type, and wraps only above font scale 1", () => {
    const room = 360 - 2 * (pagePadding(360) + 12);
    const args = ["From ₹6,000", "per bed / month · Meals included", "en", 17, 13, room] as const;
    expect(priceFitsOneLine(...args)).toBe(true);
    expect(priceFitsOneLine(...args, 1.3)).toBe(false);
  });
});

describe("joinPhrases", () => {
  it("keeps each phrase together and breaks only between phrases", () => {
    const line = joinPhrases(["Hyderabad", "22 places", "73 beds available"]);
    expect(line).toBe(
      "Hyderabad\u00a0\u00b7 22\u00a0places\u00a0\u00b7 73\u00a0beds\u00a0available",
    );
    // The only breakable spaces are the ones after a separator dot.
    expect(line.split(" ")).toHaveLength(3);
  });
  it("drops empty phrases", () => {
    expect(joinPhrases(["a b", "", "  "])).toBe("a\u00a0b");
  });
});

describe("fadeEdges", () => {
  it("shows no fade when the row fits", () => {
    expect(fadeEdges(0, 300, 300)).toEqual({ start: false, end: false });
  });
  it("fades the end at the start of an overflowing row, the start at its end, both between", () => {
    expect(fadeEdges(0, 500, 300)).toEqual({ start: false, end: true });
    expect(fadeEdges(100, 500, 300)).toEqual({ start: true, end: true });
    expect(fadeEdges(200, 500, 300)).toEqual({ start: true, end: false });
  });
});

describe("factColumns", () => {
  it("two on a phone, three on a tablet, one when the font is large", () => {
    expect(factColumns(360)).toBe(2);
    expect(factColumns(412)).toBe(2);
    expect(factColumns(800)).toBe(3);
    expect(factColumns(360, 1.5)).toBe(1);
    expect(factColumns(280)).toBe(1);
  });
});
