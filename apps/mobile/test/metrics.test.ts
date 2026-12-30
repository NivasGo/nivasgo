import { tokens } from "@nivasgo/ui-tokens";
import { describe, expect, it } from "vitest";
import { metricsAt, pagePadding } from "../src/layout-core";
import { curveAt, scaleAt } from "../src/type-core";

const numeric = (m: ReturnType<typeof metricsAt>) =>
  Object.entries(m).filter(
    (e): e is [string, number] => typeof e[1] === "number" && e[0] !== "width",
  );

describe("spacing, control heights and page padding follow the screen width (app only)", () => {
  it("scaleAt (the web's clamp line) is min up to 360dp, max from 1440dp, linear between", () => {
    expect(scaleAt(10, 20, 320)).toBe(10);
    expect(scaleAt(10, 20, 900)).toBeCloseTo(15, 5);
    expect(scaleAt(10, 20, 3000)).toBe(20);
    expect(scaleAt(10, 20, 0)).toBe(10);
  });

  it("the app curves are 1 at 360dp, step up by 440dp, flat from a 1024dp tablet, and never fall", () => {
    for (const c of ["text", "space", "pad"] as const) {
      expect(curveAt(c, 360)).toBe(1);
      expect(curveAt(c, 320)).toBe(1);
      expect(curveAt(c, 0)).toBe(1);
      expect(curveAt(c, 2000)).toBe(curveAt(c, 1024));
      let last = 0;
      for (let w = 300; w <= 1500; w += 4) {
        expect(curveAt(c, w), `${c}@${w}`).toBeGreaterThanOrEqual(last);
        last = curveAt(c, w);
      }
    }
    expect(curveAt("text", 440)).toBeCloseTo(1.09, 5);
    expect(curveAt("space", 440)).toBeGreaterThan(curveAt("text", 440));
    expect(curveAt("pad", 440)).toBeGreaterThan(curveAt("space", 440));
  });

  it("is each token's minimum at 360dp, and visibly more on a 440dp phone", () => {
    const small = metricsAt(360);
    const big = metricsAt(440);
    for (const [k, [min]] of [...Object.entries(tokens.space), ...Object.entries(tokens.control)]) {
      expect(small[k as keyof typeof small], k).toBe(min);
      expect(big[k as keyof typeof big] as number, k).toBeGreaterThan(min);
    }
    expect(small.pad).toBe(15);
    expect(big.pad).toBe(20);
    expect(small.sp(10)).toBe(10);
    expect(big.sp(16)).toBe(20);
    expect(big.tx(100)).toBe(109);
  });

  it("page padding: 15dp at 360dp, more at each wider phone, never below 12dp on a narrow one", () => {
    expect(pagePadding(360)).toBe(15);
    expect(pagePadding(320)).toBe(13);
    expect(pagePadding(200)).toBe(12);
    const phones = [375, 402, 440].map(pagePadding);
    expect(phones).toEqual([...phones].sort((a, b) => a - b));
    expect(new Set([15, ...phones]).size).toBe(4);
    expect(pagePadding(1280)).toBe(pagePadding(1024));
  });

  it("is monotonic, and fields and buttons stay at least the 44dp touch target", () => {
    let last = numeric(metricsAt(320));
    for (const w of [360, 375, 402, 440, 600, 800, 1024, 1440]) {
      const m = metricsAt(w);
      const now = numeric(m);
      now.forEach(([k, v], i) => expect(v, `${k}@${w}`).toBeGreaterThanOrEqual(last[i]![1]));
      expect(m.field).toBeGreaterThanOrEqual(tokens.touchTarget);
      expect(m.button).toBeGreaterThanOrEqual(tokens.touchTarget);
      last = now;
    }
  });
});
