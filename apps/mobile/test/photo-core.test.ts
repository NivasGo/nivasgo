import { describe, expect, it } from "vitest";
import { pickPhotoUrl } from "../src/photo-core";

const all = { url: "full", thumb_url: "thumb", card_url: "card" };

describe("pickPhotoUrl", () => {
  it("uses the thumb for a small place and the card for a wide one", () => {
    expect(pickPhotoUrl(all, 64, 2)).toBe("thumb");
    expect(pickPhotoUrl(all, 360, 2)).toBe("card");
    expect(pickPhotoUrl(all, 400, 3)).toBe("card"); // never the full 1600 on a phone
  });
  it("falls back to the next size up, then to full, when a copy is missing", () => {
    expect(pickPhotoUrl({ url: "full", card_url: "card" }, 64, 2)).toBe("card");
    expect(pickPhotoUrl({ url: "full", thumb_url: "thumb" }, 360, 2)).toBe("thumb");
    expect(pickPhotoUrl({ url: "full", thumb_url: null, card_url: null }, 64, 2)).toBe("full");
  });
});
