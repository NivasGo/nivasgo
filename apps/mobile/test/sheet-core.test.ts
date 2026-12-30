import { describe, expect, it } from "vitest";
import { DISMISS_DRAG, dragDismisses, guestSheetOpen, startsDrag } from "../src/sheet-core";

describe("sheet swipe", () => {
  it("closes on a long drag or a fast fling, springs back from a short drag", () => {
    expect(dragDismisses(DISMISS_DRAG, 0)).toBe(true);
    expect(dragDismisses(40, 1.2)).toBe(true);
    expect(dragDismisses(40, 0.2)).toBe(false);
    expect(dragDismisses(5, 2)).toBe(false);
    expect(dragDismisses(-200, -2)).toBe(false);
  });
  it("needs less travel on a low sheet (Who's staying sits at the screen's edge)", () => {
    expect(dragDismisses(60, 0.2, 186)).toBe(true);
    expect(dragDismisses(30, 0.2, 186)).toBe(false);
    expect(dragDismisses(60, 0.2, 700)).toBe(false);
  });
  it("leaves taps, sideways and upward moves alone", () => {
    expect(startsDrag(0, 20)).toBe(true);
    expect(startsDrag(0, 3)).toBe(false);
    expect(startsDrag(40, 20)).toBe(false);
    expect(startsDrag(0, -20)).toBe(false);
  });
});

describe("guest sheet", () => {
  it("opens only for a logged-out person on the request form in front", () => {
    expect(guestSheetOpen(true, false, false)).toBe(true);
    expect(guestSheetOpen(false, false, false)).toBe(false); // logged out elsewhere: the form is behind
    expect(guestSheetOpen(true, true, false)).toBe(false);
    expect(guestSheetOpen(true, false, true)).toBe(false);
  });
});
