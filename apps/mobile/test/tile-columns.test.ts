import { describe, expect, it } from "vitest";
import { tileColumns } from "../src/layout-core";

describe("tileColumns (Home trust tiles)", () => {
  it("keeps two columns while nothing is measured", () => {
    expect(tileColumns(0, 12, 54, 80)).toBe(2);
    expect(tileColumns(330, 12, 54, 0)).toBe(2);
  });
  it("two columns when the longest word fits half a tile's text column", () => {
    // 330 wide, gap 12: tile 159, text column 105.
    expect(tileColumns(330, 12, 54, 105)).toBe(2);
  });
  it("one column as soon as a word would be broken", () => {
    expect(tileColumns(330, 12, 54, 106)).toBe(1);
    // Telugu at the largest text on a 320 screen: a long word in a 290-wide grid.
    expect(tileColumns(290, 12, 70, 160)).toBe(1);
  });
});
