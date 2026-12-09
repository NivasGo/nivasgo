import type { EditsIn, Photo } from "@nivasgo/api-client";
import type { MessageKey } from "@nivasgo/i18n";
import {
  SMALL_WIDTH,
  cropAt,
  cropPixelWidth,
  downscaledSize,
  fullCrop,
  roundCrop,
  workingSize,
  zoomOf,
  type Crop,
  type Rotation,
  type Size,
} from "@nivasgo/photo-edit";

/**
 * The owner's photo editor in the app: what can change on one photo, what counts as an unsaved change, what the
 * warnings and notices say, and what goes to the API. The maths (working size, 4:3 crop, preview layout, 2400 px)
 * is `@nivasgo/photo-edit`; the server renders (apps/api/app/photos.py). Pure, so it is unit-tested.
 */

export type Label = Photo["label"];
export const LABELS: Label[] = ["room", "bathroom", "food", "building", "other"];

/** What the owner can change: zoom and centre give the crop (always 4:3 of the working image). */
export type Edits = {
  zoom: number;
  cx: number;
  cy: number;
  rotation: Rotation;
  straighten: number;
  brightness: number;
  contrast: number;
  autoFix: boolean;
};

export type Master = { url: string; width: number; height: number };
/** Why a photo can't be edited: "old" = added before the editor (no master); "later" = the API said 409 photo_not_editable. */
export type Blocked = "old" | "later" | "error";

/** A photo picked on the phone, already at most 2400 px on the long side. */
export type NewSource = { kind: "new"; uri: string; width: number; height: number };
export type Source = NewSource | { kind: "existing"; photo: Photo };

export type Item = {
  key: string;
  source: Source;
  edits: Edits;
  /** `sig` of the item as last saved (or as loaded). */
  initial: string;
  label: Label;
  cover: boolean;
  /** null: not fetched yet; "loading" while the private master is requested. */
  master: Master | "loading" | Blocked | null;
  saved: boolean;
  error: string | null;
};

export const freshEdits = (work: Size): Edits => {
  const c = fullCrop(work);
  return {
    zoom: 1,
    cx: c.x + c.w / 2,
    cy: c.y + c.h / 2,
    rotation: 0,
    straighten: 0,
    brightness: 0,
    contrast: 0,
    autoFix: false,
  };
};

/** What counts as a change on an item: the edits, the tag and the cover choice. */
export const sig = (it: { edits: Edits; label: Label; cover: boolean }) =>
  JSON.stringify([it.edits, it.label, it.cover]);

export function startItem(src: Source, i: number, coverId: string | undefined): Item {
  if (src.kind === "new") {
    const edits = freshEdits({ width: src.width, height: src.height });
    return {
      key: `n${i}`,
      source: src,
      edits,
      initial: sig({ edits, label: "room", cover: false }),
      label: "room",
      cover: false,
      master: { url: src.uri, width: src.width, height: src.height },
      saved: false,
      error: null,
    };
  }
  const p = src.photo;
  const e = p.edit;
  const known = !!(e?.has_master && e.master_width && e.master_height);
  let edits = freshEdits({ width: p.width, height: p.height });
  if (known && e) {
    const master = { width: e.master_width as number, height: e.master_height as number };
    const work = workingSize(master, e.rotation, e.straighten);
    const z = e.crop ? zoomOf(work, e.crop) : null;
    edits = {
      ...freshEdits(work),
      ...(z ? { zoom: z.zoom, cx: z.cx, cy: z.cy } : {}),
      rotation: e.rotation,
      straighten: e.straighten,
      brightness: e.brightness,
      contrast: e.contrast,
      autoFix: e.auto_fix,
    };
  }
  const cover = p.id === coverId;
  return {
    key: p.id,
    source: src,
    edits,
    initial: sig({ edits, label: p.label, cover }),
    label: p.label,
    cover,
    master: known ? null : "old",
    saved: false,
    error: null,
  };
}

/** A new photo always needs saving; an existing one only when something changed; one that can't be edited never. */
export const isPending = (it: Item): boolean => {
  if (it.master === "old" || it.master === "later" || it.master === "error") return false;
  return !it.saved && (it.source.kind === "new" || sig(it) !== it.initial);
};

/** ✕ asks before discarding when any photo has unsaved changes. */
export const needsDiscardAsk = (items: Item[]): boolean => items.some(isPending);

/** What the API says when the master can't be read: 409 photo_not_editable is "later", anything else an error. */
export const masterFailure = (code: string): Blocked =>
  code === "photo_not_editable" ? "later" : "error";

/** The reason text key for a photo that can't be edited (never an error banner). */
export const notEditableKey = (b: Blocked): MessageKey | null =>
  b === "old" ? "pe.notEditable.old" : b === "later" ? "pe.notEditable.later" : null;

/** The note on a re-edit: waiting (the current photo stays live) or rejected (with the reason). */
export function reEditNotice(
  photo: Photo | null,
): { kind: "waiting" } | { kind: "rejected"; reason: string } | null {
  const e = photo?.edit;
  if (!e) return null;
  if (e.pending) return { kind: "waiting" };
  if (e.rejection_reason) return { kind: "rejected", reason: e.rejection_reason };
  return null;
}

/** Plain-word warnings (no numbers; they never block saving). */
export function qualityWarnings(
  work: Size,
  crop: Crop,
  edits: Pick<Edits, "autoFix" | "brightness">,
  serverCodes: readonly string[],
): MessageKey[] {
  const w: MessageKey[] = [];
  if (cropPixelWidth(work, crop) < SMALL_WIDTH) w.push("pe.warn.small");
  const lightFixed = edits.autoFix || edits.brightness >= 20;
  if (!lightFixed && serverCodes.includes("dark")) w.push("pe.warn.dark");
  if (serverCodes.includes("blurry")) w.push("pe.warn.blurry");
  return w;
}

/** The body of the save call: the complete edits (crop in the API's rounding), plus the tag and the cover. */
export function saveBody(master: Size, it: Pick<Item, "edits" | "label" | "cover">) {
  const e = it.edits;
  const work = workingSize(master, e.rotation, e.straighten);
  const edits: EditsIn = {
    crop: roundCrop(cropAt(work, e.zoom, e.cx, e.cy)),
    rotation: e.rotation,
    straighten: e.straighten,
    brightness: e.brightness,
    contrast: e.contrast,
    auto_fix: e.autoFix,
  };
  return { edits, label: it.label, ...(it.cover ? { sort_order: 0 } : {}) };
}

/** The four dim bands outside the crop frame, as fractions of the stage (left, top, width, height). */
export function dimBands(
  crop: Crop,
): { left: number; top: number; width: number; height: number }[] {
  return [
    { left: 0, top: 0, width: 1, height: crop.y },
    { left: 0, top: crop.y + crop.h, width: 1, height: 1 - (crop.y + crop.h) },
    { left: 0, top: crop.y, width: crop.x, height: crop.h },
    { left: crop.x + crop.w, top: crop.y, width: 1 - (crop.x + crop.w), height: crop.h },
  ];
}

/** Resize to apply to a picked photo before upload (null: already small enough). */
export function uploadResize(size: Size): Size | null {
  const target = downscaledSize(size);
  return target.width === size.width && target.height === size.height ? null : target;
}

/** "Check crops": the photos that were cut automatically, and how many the owner has checked. */
export function cropProgress(photos: Photo[]) {
  const list = photos.filter((p) => p.edit?.has_master);
  const done = list.filter((p) => p.edit?.crop_checked).length;
  return { list, done, all: list.length > 0 && done === list.length };
}

/** "Looks good" is only for photos not checked yet; a checked photo shows "Checked" and "Adjust". */
export const showLooksGood = (p: Photo): boolean => !p.edit?.crop_checked;

/** Does the owner still have crops to check (the "Check crops" entry)? */
export const hasUncheckedCrops = (photos: Photo[]): boolean =>
  photos.some((p) => p.edit?.has_master && !p.edit.crop_checked);
