import { tokens } from "@nivasgo/ui-tokens";
import { describe, expect, it } from "vitest";
import { metricsAt } from "../src/layout-core";
import { scaleAt } from "../src/type-core";

describe("spacing and control heights follow the screen width", () => {
  it("scaleAt is min up to 360dp, max from 1440dp, linear between", () => {
    expect(scaleAt(10, 20, 320)).toBe(10);
    expect(scaleAt(10, 20, 360)).toBe(10);
    expect(scaleAt(10, 20, 900)).toBeCloseTo(15, 5);
    expect(scaleAt(10, 20, 1440)).toBe(20);
    expect(scaleAt(10, 20, 3000)).toBe(20);
    expect(scaleAt(10, 20, 0)).toBe(10);
  });

  it("every token is its minimum on a small phone and its maximum on a wide screen", () => {
    const small = metricsAt(360);
    const wide = metricsAt(1440);
    for (const [k, [min, max]] of [
      ...Object.entries(tokens.space),
      ...Object.entries(tokens.control),
    ]) {
      expect(small[k as keyof typeof small], k).toBe(min);
      expect(wide[k as keyof typeof wide], k).toBe(max);
    }
  });

  it("is monotonic and a chip's visual height stays under the 44dp touch target (the tap area adds the rest)", () => {
    let last = metricsAt(320);
    for (const w of [360, 411, 480, 600, 800, 1200, 1440]) {
      const m = metricsAt(w);
      for (const k of Object.keys(m) as (keyof typeof m)[])
        expect(m[k], `${k}@${w}`).toBeGreaterThanOrEqual(last[k]);
      expect(m.chip).toBeLessThan(tokens.touchTarget);
      expect(m.field).toBeGreaterThanOrEqual(tokens.touchTarget);
      last = m;
    }
  });
});
