import { describe, expect, it } from "vitest";
import { isSpot, placeKind, splitTyped } from "../src/place-core";

describe("place-core", () => {
  it("bolds the typed letters wherever they first appear", () => {
    expect(splitTyped("Madhapur", "dha")).toEqual(["Ma", "dha", "pur"]);
    expect(splitTyped("Madhapur", "  MAD ")).toEqual(["", "Mad", "hapur"]);
    expect(splitTyped("Madhapur", "xyz")).toEqual(["Madhapur", "", ""]);
    expect(splitTyped("Madhapur", "")).toEqual(["Madhapur", "", ""]);
  });
  it("names the kind of a row, landmarks by what they are", () => {
    expect(placeKind({ kind: "locality" })).toBe("locality");
    expect(placeKind({ kind: "landmark", landmark_kind: "metro" })).toBe("metro");
    expect(placeKind({ kind: "landmark" })).toBe("office");
  });
  it("puts colleges, offices and transit under their own heading, not areas or listings", () => {
    expect(isSpot({ kind: "landmark", landmark_kind: "college" })).toBe(true);
    expect(isSpot({ kind: "landmark", landmark_kind: "area" })).toBe(false);
    expect(isSpot({ kind: "locality" })).toBe(false);
    expect(isSpot({ kind: "listing" })).toBe(false);
  });
});
