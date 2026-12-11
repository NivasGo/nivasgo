/**
 * Photo editor maths. The server renders (apps/api/app/photos.py); this only previews, so every rule here mirrors
 * it: rotate by quarter turns, straighten with a zoom that leaves no empty corner, then a crop that is exactly
 * 4:3 in pixels of that working image. Crop values are fractions of the working image.
 */

export const PHOTO_RATIO = 4 / 3;
/**
 * Uploads are downscaled so their widest 4:3 crop is at most this wide, and their long side at most
 * `UPLOAD_LONG_EDGE` (the server master uses the same rule: app/photos.py master_size).
 */
export const UPLOAD_EDGE = 2400;
export const UPLOAD_LONG_EDGE = 4800;
export const STRAIGHTEN_MAX = 10;
export const ADJUST_MAX = 50;

export type Crop = { x: number; y: number; w: number; h: number };
export type Size = { width: number; height: number };
export type Rotation = 0 | 90 | 180 | 270;

/** Python's round(): halves go to the even number, so sizes match the server's. */
function pyRound(n: number): number {
  const f = Math.floor(n);
  const d = n - f;
  if (d < 0.5) return f;
  if (d > 0.5) return f + 1;
  return f % 2 === 0 ? f : f + 1;
}

/** Scale that lets a straightened canvas of this size be cut without empty corners (`_zoom_for`). */
export function zoomFor(width: number, height: number, degrees: number): number {
  const a = (Math.abs(degrees) * Math.PI) / 180;
  return Math.cos(a) + Math.sin(a) * Math.max(width / height, height / width);
}

/** Pixel size of the working image (`working_size`): what crop fractions refer to. */
export function workingSize(master: Size, rotation: Rotation = 0, straighten = 0): Size {
  let { width, height } = master;
  if (rotation === 90 || rotation === 270) [width, height] = [height, width];
  if (straighten) {
    const z = zoomFor(width, height, straighten);
    width = Math.max(1, pyRound(width / z));
    height = Math.max(1, pyRound(height / z));
  }
  return { width, height };
}

const clamp = (n: number, lo: number, hi: number) => Math.min(Math.max(n, lo), hi);

/** The largest 4:3 crop of a working image (zoom 1), centred; a tall image sits a little high (ceilings matter less). */
export function fullCrop(work: Size): Crop {
  const wide = work.width / work.height > PHOTO_RATIO;
  const pw = wide ? work.height * PHOTO_RATIO : work.width;
  const ph = pw / PHOTO_RATIO;
  const w = pw / work.width;
  const h = ph / work.height;
  const y = work.height > work.width ? (1 - h) * 0.4 : (1 - h) / 2;
  return { x: (1 - w) / 2, y, w, h };
}

/** A 4:3 crop at a zoom (1 = the largest), centred on (cx, cy) as fractions, kept inside the image. */
export function cropAt(work: Size, zoom: number, cx: number, cy: number): Crop {
  const big = fullCrop(work);
  const z = clamp(zoom, 1, 4);
  const w = big.w / z;
  const h = big.h / z;
  return { x: clamp(cx - w / 2, 0, 1 - w), y: clamp(cy - h / 2, 0, 1 - h), w, h };
}

/** Zoom and centre of a crop (the reverse of `cropAt`). */
export function zoomOf(work: Size, crop: Crop): { zoom: number; cx: number; cy: number } {
  const big = fullCrop(work);
  return { zoom: clamp(big.w / crop.w, 1, 4), cx: crop.x + crop.w / 2, cy: crop.y + crop.h / 2 };
}

/**
 * Drag the photo behind a fixed 4:3 frame `frameWidth` px wide: the photo follows the finger, so the crop centre
 * moves the other way, by the drag as a share of the frame times the crop's size. Returns the new, clamped centre.
 */
export function panCentre(
  work: Size,
  zoom: number,
  from: { cx: number; cy: number },
  dx: number,
  dy: number,
  frameWidth: number,
): { cx: number; cy: number } {
  const crop = cropAt(work, zoom, from.cx, from.cy);
  const frameHeight = frameWidth / PHOTO_RATIO;
  const next = cropAt(
    work,
    zoom,
    from.cx - (dx * crop.w) / frameWidth,
    from.cy - (dy * crop.h) / frameHeight,
  );
  return { cx: next.x + next.w / 2, cy: next.y + next.h / 2 };
}

/** True while the crop is the automatic one of a tall photo: nothing turned, straightened, zoomed or moved by the owner. */
export function isAutoTallCrop(
  master: Size,
  edits: { rotation: Rotation; straighten: number; zoom: number; cx: number; cy: number },
): boolean {
  if (master.height <= master.width || edits.rotation !== 0 || edits.straighten !== 0) return false;
  if (Math.abs(edits.zoom - 1) > 0.005) return false;
  const auto = fullCrop(master);
  return (
    Math.abs(edits.cx - (auto.x + auto.w / 2)) < 0.005 &&
    Math.abs(edits.cy - (auto.y + auto.h / 2)) < 0.005
  );
}

/** Is the crop exactly 4:3 in pixels of the working image (the server allows 2% either way)? */
export function isCrop43(work: Size, crop: Crop, tolerance = 0.02): boolean {
  return Math.abs((crop.w * work.width) / (crop.h * work.height) / PHOTO_RATIO - 1) <= tolerance;
}

export type Layout = { width: number; height: number; left: number; top: number; rotate: number };

/**
 * Where to put the (unrotated) master inside a 4:3 frame `frameWidth` px wide so the frame shows exactly the crop.
 * The master is turned about its own centre by rotation + straighten (both clockwise, like CSS rotate), and the
 * working image is the centre of that turned canvas, so the master's centre lands on the working image's centre.
 */
export function previewLayout(
  master: Size,
  rotation: Rotation,
  straighten: number,
  crop: Crop,
  frameWidth: number,
): Layout {
  const work = workingSize(master, rotation, straighten);
  const scale = frameWidth / (crop.w * work.width); // frame px per working-image px
  const width = master.width * scale;
  const height = master.height * scale;
  const centreX = (work.width / 2 - crop.x * work.width) * scale;
  const centreY = (work.height / 2 - crop.y * work.height) * scale;
  return {
    width,
    height,
    left: centreX - width / 2,
    top: centreY - height / 2,
    rotate: rotation + straighten,
  };
}

/** CSS filter approximating the server's brightness, contrast and auto-fix (preview only). */
export function previewFilter(brightness: number, contrast: number, autoFix: boolean): string {
  const parts: string[] = [];
  if (brightness) parts.push(`brightness(${1 + brightness / 100})`);
  if (contrast) parts.push(`contrast(${1 + contrast / 100})`);
  if (autoFix) parts.push("contrast(1.12) brightness(1.08)");
  return parts.join(" ") || "none";
}

/**
 * Size to draw an upload at: the same picture, never enlarged, its widest 4:3 crop at most `UPLOAD_EDGE` wide and
 * its long side at most `UPLOAD_LONG_EDGE`. Capping only the long side starved tall phone photos: a 1836x4080
 * portrait became 1080 wide, under `SMALL_WIDTH`, so every one warned "small".
 */
export function downscaledSize(size: Size): Size {
  const cropWidth = Math.min(size.width, size.height * PHOTO_RATIO);
  const k = Math.min(
    1,
    UPLOAD_EDGE / cropWidth,
    UPLOAD_LONG_EDGE / Math.max(size.width, size.height),
  );
  if (k >= 1) return { ...size };
  return {
    width: Math.max(1, Math.round(size.width * k)),
    height: Math.max(1, Math.round(size.height * k)),
  };
}

/** Photos look sharp from this many pixels wide after the crop (the server's "small" warning). */
export const SMALL_WIDTH = 1200;

/** Width in pixels of the crop, on the working image. */
export function cropPixelWidth(work: Size, crop: Crop): number {
  return Math.round(crop.w * work.width);
}

/** Is the crop narrower than `SMALL_WIDTH` pixels? Recomputed from the zoom, so the warning follows the slider. */
export function isSmallCrop(work: Size, crop: Crop): boolean {
  return cropPixelWidth(work, crop) < SMALL_WIDTH;
}

/**
 * The most zoom (1 = the largest crop) that still keeps the crop `SMALL_WIDTH` pixels wide; above it the photo
 * will look soft. 1 when even the largest crop is already small.
 */
export function sharpZoomLimit(work: Size): number {
  const full = cropPixelWidth(work, fullCrop(work));
  return Math.max(1, full / SMALL_WIDTH);
}

/** Crop for the API: six decimals, rounded down so it never leaves the image (x + w <= 1). */
export function roundCrop(crop: Crop): Crop {
  const f = (n: number) => Math.floor(n * 1e6) / 1e6;
  return { x: f(crop.x), y: f(crop.y), w: f(crop.w), h: f(crop.h) };
}
