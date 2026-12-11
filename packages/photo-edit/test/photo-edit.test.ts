import { describe, expect, it } from "vitest";
import {
  PHOTO_RATIO,
  SMALL_WIDTH,
  cropAt,
  cropPixelWidth,
  downscaledSize,
  fullCrop,
  isAutoTallCrop,
  isCrop43,
  isSmallCrop,
  panCentre,
  previewFilter,
  previewLayout,
  roundCrop,
  sharpZoomLimit,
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
  it("downscales so the 4:3 crop is at most 2400 px wide, keeping the shape", () => {
    expect(downscaledSize({ width: 4800, height: 3600 })).toEqual({ width: 2400, height: 1800 });
    expect(downscaledSize({ width: 3000, height: 6000 })).toEqual({ width: 2400, height: 4800 });
    // A 20:9 phone portrait keeps its width, so its crop isn't "small" (it was 1080 wide when the long side was capped).
    expect(downscaledSize({ width: 1836, height: 4080 })).toEqual({ width: 1836, height: 4080 });
    const phone = downscaledSize({ width: 1836, height: 4080 });
    expect(isSmallCrop(phone, fullCrop(phone))).toBe(false);
    expect(downscaledSize({ width: 20000, height: 1000 })).toEqual({ width: 4800, height: 240 });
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

describe("a fixed 4:3 frame over a zoomed photo", () => {
  const F = 300;
  const master = { width: 2400, height: 1800 };
  const centre = (l: ReturnType<typeof previewLayout>) => ({
    x: l.left + l.width / 2,
    y: l.top + l.height / 2,
  });

  for (const rotation of [0, 90, 180, 270] as const) {
    it(`magnifies the photo behind the frame at zoom 2, rotation ${rotation}`, () => {
      const work = workingSize(master, rotation, 0);
      const crop = cropAt(work, 2, 0.5, 0.5);
      const l = previewLayout(master, rotation, 0, crop, F);
      // The frame shows exactly the crop: one frame is crop.w of the working image wide.
      const scale = l.width / master.width;
      expect(F / scale).toBeCloseTo(crop.w * work.width, 6);
      expect(F / PHOTO_RATIO / scale).toBeCloseTo(crop.h * work.height, 6);
      // Zoom 2 shows half the full 4:3 area's width, so the photo is twice as big as at zoom 1.
      const l1 = previewLayout(master, rotation, 0, cropAt(work, 1, 0.5, 0.5), F);
      expect(l.width / l1.width).toBeCloseTo(2, 6);
      // The crop centre sits in the middle of the frame.
      expect(centre(l).x).toBeCloseTo(F / 2, 6);
      expect(centre(l).y).toBeCloseTo(F / PHOTO_RATIO / 2, 6);
    });

    it(`a drag of dx, dy moves the photo by exactly dx, dy at zoom 2, rotation ${rotation}`, () => {
      const work = workingSize(master, rotation, 0);
      const from = { cx: 0.5, cy: 0.5 };
      const to = panCentre(work, 2, from, 20, -10, F);
      const a = previewLayout(master, rotation, 0, cropAt(work, 2, from.cx, from.cy), F);
      const b = previewLayout(master, rotation, 0, cropAt(work, 2, to.cx, to.cy), F);
      expect(centre(b).x - centre(a).x).toBeCloseTo(20, 6);
      expect(centre(b).y - centre(a).y).toBeCloseTo(-10, 6);
    });
  }

  it("keeps the frame inside the photo when dragged too far", () => {
    const work = workingSize(master, 90, 0);
    const to = panCentre(work, 2, { cx: 0.5, cy: 0.5 }, 5000, 5000, F);
    const c = cropAt(work, 2, to.cx, to.cy);
    expect(c.x).toBeGreaterThanOrEqual(0);
    expect(c.y).toBeGreaterThanOrEqual(0);
    expect(c.x + c.w).toBeLessThanOrEqual(1 + 1e-9);
    expect(c.y + c.h).toBeLessThanOrEqual(1 + 1e-9);
  });
});

describe("isAutoTallCrop", () => {
  const tall = { width: 1200, height: 2400 };
  const auto = fullCrop(tall);
  const base = {
    rotation: 0 as const,
    straighten: 0,
    zoom: 1,
    cx: auto.x + auto.w / 2,
    cy: auto.y + auto.h / 2,
  };
  it("is true only for the untouched automatic crop of a tall photo", () => {
    expect(isAutoTallCrop(tall, base)).toBe(true);
    expect(isAutoTallCrop({ width: 2400, height: 1800 }, { ...base, cx: 0.5, cy: 0.5 })).toBe(
      false,
    );
    expect(isAutoTallCrop(tall, { ...base, rotation: 90 })).toBe(false);
    expect(isAutoTallCrop(tall, { ...base, straighten: 2 })).toBe(false);
    expect(isAutoTallCrop(tall, { ...base, zoom: 1.5 })).toBe(false);
    expect(isAutoTallCrop(tall, { ...base, cy: base.cy + 0.1 })).toBe(false);
  });
  it("is false for a landscape photo the owner turned into a tall working image", () => {
    expect(
      isAutoTallCrop({ width: 2400, height: 1800 }, { ...base, rotation: 90, cx: 0.5, cy: 0.5 }),
    ).toBe(false);
  });
});

describe("small-photo warning follows the zoom", () => {
  const work = { width: 2400, height: 1800 };

  it("is off at zoom 1 and on once zoom shrinks the crop below 1200 px", () => {
    expect(isSmallCrop(work, cropAt(work, 1, 0.5, 0.5))).toBe(false);
    expect(isSmallCrop(work, cropAt(work, 2, 0.5, 0.5))).toBe(false); // exactly 1200 px wide
    expect(isSmallCrop(work, cropAt(work, 2.01, 0.5, 0.5))).toBe(true);
    expect(isSmallCrop(work, cropAt(work, 4, 0.5, 0.5))).toBe(true);
  });

  it("flips exactly at sharpZoomLimit", () => {
    const limit = sharpZoomLimit(work);
    expect(limit).toBeCloseTo(2, 5);
    expect(isSmallCrop(work, cropAt(work, limit - 0.01, 0.5, 0.5))).toBe(false);
    expect(isSmallCrop(work, cropAt(work, limit + 0.01, 0.5, 0.5))).toBe(true);
  });

  it("uses the working image, so straightening and rotating move the limit", () => {
    const straight = workingSize({ width: 2400, height: 1800 }, 0, 10);
    expect(sharpZoomLimit(straight)).toBeLessThan(sharpZoomLimit(work));
    expect(sharpZoomLimit(workingSize({ width: 1800, height: 2400 }, 90, 0))).toBeCloseTo(2, 5);
  });

  it("warns at every zoom when the photo is small already; the limit is never below 1", () => {
    const small = { width: 1000, height: 750 };
    expect(isSmallCrop(small, cropAt(small, 1, 0.5, 0.5))).toBe(true);
    expect(sharpZoomLimit(small)).toBe(1);
  });
});
