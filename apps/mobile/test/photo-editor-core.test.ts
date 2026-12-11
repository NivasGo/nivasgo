import type { Photo } from "@nivasgo/api-client";
import { en, te } from "@nivasgo/i18n";
import { isCrop43, workingSize } from "@nivasgo/photo-edit";
import { describe, expect, it } from "vitest";
import {
  cropProgress,
  dimBands,
  hasUncheckedCrops,
  isPending,
  masterFailure,
  needsDiscardAsk,
  notEditableKey,
  qualityWarnings,
  reEditNotice,
  saveBody,
  showLooksGood,
  sig,
  startItem,
  uploadResize,
  type Item,
} from "../src/photo-editor-core";

const edit = (over: Partial<NonNullable<Photo["edit"]>> = {}): NonNullable<Photo["edit"]> => ({
  has_master: true,
  master_width: 2400,
  master_height: 1800,
  crop: { x: 0, y: 0, w: 1, h: 1 },
  rotation: 0,
  straighten: 0,
  brightness: 0,
  contrast: 0,
  auto_fix: false,
  edit_version: 1,
  crop_checked: false,
  quality: [],
  pending: false,
  pending_url: null,
  rejection_reason: null,
  ...over,
});
const photo = (id: string, e: Partial<NonNullable<Photo["edit"]>> | null = {}): Photo =>
  ({
    id,
    label: "room",
    width: 1600,
    height: 1200,
    status: "approved",
    purpose: "listing_photo",
    edit: e === null ? null : edit(e),
  }) as unknown as Photo;
const existing = (p: Photo, cover?: string) => startItem({ kind: "existing", photo: p }, 0, cover);
const withMaster = (it: Item): Item => ({
  ...it,
  master: { url: "u", width: 2400, height: 1800 },
});

describe("pending changes (one Save, edits kept while switching)", () => {
  it("a new photo always needs saving", () => {
    const it = startItem({ kind: "new", uri: "f", width: 2400, height: 1800 }, 0, undefined);
    expect(isPending(it)).toBe(true);
  });

  it("an untouched existing photo is not pending; a change is, and stays when you switch away", () => {
    const it = withMaster(existing(photo("a")));
    expect(isPending(it)).toBe(false);
    const changed = { ...it, edits: { ...it.edits, brightness: 10 } };
    expect(isPending(changed)).toBe(true);
    // Switching photos only changes which item is shown: the edited item keeps its edits.
    const all = [changed, withMaster(existing(photo("b")))];
    expect(all[0]?.edits.brightness).toBe(10);
    expect(all.filter(isPending)).toHaveLength(1);
  });

  it("a tag or cover change counts; a saved photo is not pending again", () => {
    const it = withMaster(existing(photo("a")));
    expect(isPending({ ...it, label: "bathroom" })).toBe(true);
    expect(isPending({ ...it, cover: true })).toBe(true);
    const saved = { ...it, label: "food" as const };
    expect(isPending({ ...saved, initial: sig(saved) })).toBe(false);
    expect(isPending({ ...saved, saved: true })).toBe(false);
  });

  it("✕ asks only when something is unsaved", () => {
    const clean = withMaster(existing(photo("a")));
    expect(needsDiscardAsk([clean])).toBe(false);
    expect(
      needsDiscardAsk([clean, { ...clean, key: "b", edits: { ...clean.edits, contrast: -5 } }]),
    ).toBe(true);
  });
});

describe("photos that can't be edited show a reason, not an error", () => {
  it("has_master false: 'old', not pending, with the old-photo reason", () => {
    const it = existing(photo("a", { has_master: false, master_width: null, master_height: null }));
    expect(it.master).toBe("old");
    expect(isPending({ ...it, edits: { ...it.edits, brightness: 5 } })).toBe(false);
    expect(notEditableKey("old")).toBe("pe.notEditable.old");
  });

  it("a 409 photo_not_editable is 'later' with its own reason; other codes are a plain error", () => {
    expect(masterFailure("photo_not_editable")).toBe("later");
    expect(notEditableKey("later")).toBe("pe.notEditable.later");
    expect(masterFailure("network_error")).toBe("error");
    expect(notEditableKey("error")).toBeNull();
  });
});

describe("re-edit notices", () => {
  it("pending: the current photo stays live", () => {
    expect(reEditNotice(photo("a", { pending: true }))).toEqual({ kind: "waiting" });
    expect(en["pe.waiting"]).toContain("current photo stays live");
  });
  it("rejected: shows the reason; no notice otherwise", () => {
    expect(reEditNotice(photo("a", { rejection_reason: "Too dark" }))).toEqual({
      kind: "rejected",
      reason: "Too dark",
    });
    expect(reEditNotice(photo("a"))).toBeNull();
    expect(reEditNotice(photo("a", null))).toBeNull();
  });
});

describe("quality warnings are plain words with no numbers", () => {
  const big = { width: 2400, height: 1800 };
  const full = { x: 0, y: 0, w: 1, h: 1 };
  const calm = { autoFix: false, brightness: 0 };
  it("small crop, dark and blurry each warn; a good photo does not", () => {
    expect(qualityWarnings(big, full, calm, [])).toEqual([]);
    expect(qualityWarnings({ width: 1000, height: 750 }, full, calm, [])).toEqual([
      "pe.warn.small",
    ]);
    expect(qualityWarnings(big, full, calm, ["dark", "blurry"])).toEqual([
      "pe.warn.dark",
      "pe.warn.blurry",
    ]);
  });
  it("Auto-fix or +20 brightness answers the dark warning", () => {
    expect(qualityWarnings(big, full, { autoFix: true, brightness: 0 }, ["dark"])).toEqual([]);
    expect(qualityWarnings(big, full, { autoFix: false, brightness: 20 }, ["dark"])).toEqual([]);
  });
  it("the strings (en and te) have no digits", () => {
    for (const k of ["pe.warn.small", "pe.warn.dark", "pe.warn.blurry"] as const) {
      expect(en[k]).not.toMatch(/\d/);
      expect(te[k]).not.toMatch(/\d/);
    }
  });
});

describe("what is sent on Save", () => {
  it("is a 4:3 crop inside the image with the tag, and the cover as position 0", () => {
    const it = withMaster(existing(photo("a")));
    const body = saveBody(
      { width: 2400, height: 1800 },
      {
        ...it,
        label: "bathroom",
        cover: true,
        edits: { ...it.edits, zoom: 2, straighten: 3, rotation: 90 },
      },
    );
    const crop = body.edits.crop;
    expect(crop).toBeTruthy();
    if (!crop) return;
    expect(crop.x + crop.w).toBeLessThanOrEqual(1);
    expect(crop.y + crop.h).toBeLessThanOrEqual(1);
    expect(isCrop43(workingSize({ width: 2400, height: 1800 }, 90, 3), crop)).toBe(true);
    expect(body).toMatchObject({ label: "bathroom", sort_order: 0 });
    expect(body.edits).toMatchObject({ rotation: 90, straighten: 3, auto_fix: false });
  });
  it("no sort_order unless it is made the cover", () => {
    const it = withMaster(existing(photo("a")));
    expect(saveBody({ width: 2400, height: 1800 }, it)).not.toHaveProperty("sort_order");
  });
});

describe("downscale before upload", () => {
  it("shrinks so the 4:3 crop is at most 2400 px wide, keeping the shape; leaves smaller photos alone", () => {
    expect(uploadResize({ width: 4000, height: 3000 })).toEqual({ width: 2400, height: 1800 });
    expect(uploadResize({ width: 3000, height: 4000 })).toEqual({ width: 2400, height: 3200 });
    expect(uploadResize({ width: 1836, height: 4080 })).toBeNull(); // a phone portrait keeps its width
    expect(uploadResize({ width: 2400, height: 1800 })).toBeNull();
    expect(uploadResize({ width: 1200, height: 900 })).toBeNull();
  });
});

describe("dimming outside the crop", () => {
  it("four bands cover everything but the crop", () => {
    const crop = { x: 0.1, y: 0.2, w: 0.6, h: 0.45 };
    const area = dimBands(crop).reduce((a, b) => a + b.width * b.height, 0);
    expect(area).toBeCloseTo(1 - crop.w * crop.h, 6);
  });
  it("a full crop dims nothing", () => {
    expect(dimBands({ x: 0, y: 0, w: 1, h: 1 }).every((b) => b.width * b.height === 0)).toBe(true);
  });
});

describe("Check crops", () => {
  const list = [photo("a", { crop_checked: true }), photo("b"), photo("c", { has_master: false })];
  it("counts only photos with a master and offers 'Looks good' only on unchecked ones", () => {
    expect(cropProgress(list)).toMatchObject({ done: 1, all: false });
    expect(cropProgress(list).list).toHaveLength(2);
    expect(showLooksGood(list[0] as Photo)).toBe(false);
    expect(showLooksGood(list[1] as Photo)).toBe(true);
  });
  it("the entry shows while any crop is unchecked", () => {
    expect(hasUncheckedCrops(list)).toBe(true);
    expect(hasUncheckedCrops([photo("a", { crop_checked: true })])).toBe(false);
    expect(cropProgress([photo("a", { crop_checked: true })]).all).toBe(true);
  });
});

describe("app strings", () => {
  it("every new app key has English and Telugu", () => {
    for (const k of Object.keys(en).filter((k) => k.startsWith("pe.app."))) {
      expect(te[k as keyof typeof te], k).toBeTruthy();
    }
  });
});
