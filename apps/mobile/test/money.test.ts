import { describe, expect, it } from "vitest";
import { rupeesToPaise } from "../src/money";

describe("rupees typed on the phone", () => {
  it("become integer paise", () => {
    expect(rupeesToPaise("4500")).toBe(450000);
    expect(rupeesToPaise("4,500")).toBe(450000);
    expect(rupeesToPaise("₹ 1,38,500")).toBe(13850000);
    expect(rupeesToPaise("4500.5")).toBe(450050);
    expect(rupeesToPaise("4500.05")).toBe(450005);
  });
  it("refuse anything else", () => {
    for (const bad of ["", "0", "-5", "4500.123", "abc", "12345678", "1e5", "4.5.6"]) {
      expect(rupeesToPaise(bad)).toBeNull();
    }
  });
});
