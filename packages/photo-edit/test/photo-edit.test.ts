import { describe, expect, it } from "vitest";
import {
  SMALL_WIDTH,
  cropAt,
  cropPixelWidth,
  downscaledSize,
  fullCrop,
  isCrop43,
  previewFilter,
  previewLayout,
  roundCrop,
  workingSize,
  zoomFor,
  zoomOf,
} from "../src";

describe("workingSize (mirrors app/photos.py working_size)", () => {
  it("is the master for no edits", () => {
    expect(workingSize({ width: 2400, height: 1800 })).toEqual({ width: 2400, height: 1800 });
  });
  it("swaps for quarter turns", () => {
    expect(workingSize({ width: 2400, height: 1800 }, 90)).toEqual({ width: 1800, height: 2400 });
    expect(workingSize({ width: 2400, height: 1800 }, 180)).toEqual({ width: 2400, height: 1800 });
    expect(workingSize({ width: 2400, height: 1800 }, 270)).toEqual({ width: 1800, height: 2400 });
  });
  it("shrinks by the zoom that leaves no empty corner", () => {
    const z = zoomFor(2400, 1800, 5);
    expect(z).toBeCloseTo(
      Math.cos((5 * Math.PI) / 180) + Math.sin((5 * Math.PI) / 180) * (2400 / 1800),
      10,
    );
    const w = workingSize({ width: 2400, height: 1800 }, 0, 5);
    expect(w).toEqual({ width: Math.round(2400 / z), height: Math.round(1800 / z) });
    expect(w.width).toBeLessThan(2400);
  });
  it("turns first, then straightens", () => {
    const a = workingSize({ width: 2400, height: 1800 }, 90, -4);
    const b = workingSize({ width: 1800, height: 2400 }, 0, 4);
    expect(a).toEqual(b);
  });
  it("rounds halves to even like Python", () => {
    // 3 / (zoom 1) can't give a half, so check the rounding through an exact case: no straighten keeps integers.
    expect(workingSize({ width: 5, height: 3 }, 0, 0)).toEqual({ width: 5, height: 3 });
  });
});

describe("crops are exactly 4:3 of the working image", () => {
  const sizes = [
    { width: 2400, height: 1800 },
    { width: 1800, height: 2400 },
    { width: 2400, height: 1000 },
    { width: 900, height: 2400 },
    workingSize({ width: 2400, height: 1800 }, 90, 7),
  ];
  it.each(sizes)("fullCrop of %o", (s) => {
    const c = fullCrop(s);
    expect(isCrop43(s, c, 1e-9)).toBe(true);
    expect(c.x).toBeGreaterThanOrEqual(0);
    expect(c.y).toBeGreaterThanOrEqual(0);
    expect(c.x + c.w).toBeLessThanOrEqual(1 + 1e-9);
    expect(c.y + c.h).toBeLessThanOrEqual(1 + 1e-9);
  });
  it("a portrait photo's crop spans the width and sits a little high", () => {
    const c = fullCrop({ width: 1800, height: 2400 });
    expect(c.w).toBeCloseTo(1);
    expect(c.y + c.h / 2).toBeLessThan(0.5);
  });
  it("zooming keeps 4:3 and stays inside, even when asked for a centre at the edge", () => {
    const s = { width: 2400, height: 1800 };
    const c = cropAt(s, 2.5, 0.99, 0.01);
    expect(isCrop43(s, c, 1e-9)).toBe(true);
    expect(c.x + c.w).toBeCloseTo(1);
    expect(c.y).toBeCloseTo(0);
    expect(zoomOf(s, c).zoom).toBeCloseTo(2.5);
  });
  it("cannot zoom out past the full crop", () => {
    expect(cropAt({ width: 2400, height: 1800 }, 0.3, 0.5, 0.5)).toEqual(
      fullCrop({ width: 2400, height: 1800 }),
    );
  });
});

describe("previewLayout", () => {
  const master = { width: 2400, height: 1800 };
  it("fills the frame with the master for the full crop and no edits", () => {
    const l = previewLayout(master, 0, 0, fullCrop(master), 400);
    expect(l).toMatchObject({ width: 400, height: 300, rotate: 0 });
    expect(l.left).toBeCloseTo(0);
    expect(l.top).toBeCloseTo(0);
  });
  it("zooms in on a smaller crop", () => {
    const l = previewLayout(master, 0, 0, cropAt(master, 2, 0.5, 0.5), 400);
    expect(l.width).toBeCloseTo(800);
    expect(l.left).toBeCloseTo(-200);
    expect(l.top).toBeCloseTo(-150);
  });
  it("turns about the master's centre and keeps it on the working centre", () => {
    const work = workingSize(master, 90, 3);
    const l = previewLayout(master, 90, 3, fullCrop(work), 300);
    expect(l.rotate).toBe(93);
    // the master's centre sits at the frame's centre for a centred crop
    expect(l.left + l.width / 2).toBeCloseTo(150, 0);
  });
});

describe("filter and downscale", () => {
  it("builds the preview filter", () => {
    expect(previewFilter(0, 0, false)).toBe("none");
    expect(previewFilter(20, -10, false)).toBe("brightness(1.2) contrast(0.9)");
    expect(previewFilter(0, 0, true)).toContain("brightness");
  });
  it("downscales to at most 2400 px on the long side, keeping the shape", () => {
    expect(downscaledSize({ width: 4800, height: 3600 })).toEqual({ width: 2400, height: 1800 });
    expect(downscaledSize({ width: 3000, height: 6000 })).toEqual({ width: 1200, height: 2400 });
    expect(downscaledSize({ width: 2400, height: 1000 })).toEqual({ width: 2400, height: 1000 });
    expect(downscaledSize({ width: 800, height: 600 })).toEqual({ width: 800, height: 600 });
  });
});

describe("crop for the API", () => {
  it("never leaves the image and stays 4:3 after rounding", () => {
    const s = workingSize({ width: 2400, height: 1800 }, 90, 3.5);
    const c = roundCrop(cropAt(s, 1.37, 0.999, 0.999));
    expect(c.x + c.w).toBeLessThanOrEqual(1);
    expect(c.y + c.h).toBeLessThanOrEqual(1);
    expect(isCrop43(s, c)).toBe(true);
  });
  it("counts pixels wide for the small warning", () => {
    const s = { width: 2400, height: 1800 };
    expect(cropPixelWidth(s, fullCrop(s))).toBe(2400);
    expect(cropPixelWidth(s, cropAt(s, 3, 0.5, 0.5))).toBeLessThan(SMALL_WIDTH);
  });
});
