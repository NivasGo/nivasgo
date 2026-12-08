/**
 * Resized copies of a photo (thumb 320, card 720 and the full 1600 px wide WebP; apps/api/app/photos.py).
 * The API gives `thumb_url` / `card_url` only when that copy exists; a missing size is left out of the srcset, so
 * the browser falls back to the next one and, with none, to the full photo.
 */
export type PhotoSizes = {
  url: string;
  thumb_url?: string | null;
  card_url?: string | null;
  width: number;
};

export const THUMB_WIDTH = 320;
export const CARD_WIDTH = 720;

/** `srcset` for <img>: thumb 320w, card 720w, full at its own width. Undefined when only the full photo exists. */
export function photoSrcSet(p: PhotoSizes): string | undefined {
  const parts: string[] = [];
  if (p.thumb_url) parts.push(`${p.thumb_url} ${THUMB_WIDTH}w`);
  if (p.card_url) parts.push(`${p.card_url} ${CARD_WIDTH}w`);
  if (parts.length === 0) return undefined;
  parts.push(`${p.url} ${Math.max(p.width, CARD_WIDTH + 1)}w`);
  return parts.join(", ");
}
