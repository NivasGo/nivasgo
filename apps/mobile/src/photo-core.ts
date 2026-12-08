/**
 * Which resized copy of a photo to load (thumb 320, card 720, full 1600 px wide; apps/api/app/photos.py): the
 * smallest one that is at least `dp` device-independent pixels wide at the screen's pixel ratio, capped at the card
 * (a phone never needs the full 1600). A copy the API did not give (null) is skipped; with none, the full photo.
 */
export type PhotoUrls = { url: string; thumb_url?: string | null; card_url?: string | null };

const THUMB_WIDTH = 320;
const CARD_WIDTH = 720;

export function pickPhotoUrl(photo: PhotoUrls, dp: number, pixelRatio: number): string {
  const needed = dp * pixelRatio;
  if (photo.thumb_url && needed <= THUMB_WIDTH) return photo.thumb_url;
  if (photo.card_url && needed <= CARD_WIDTH) return photo.card_url;
  // Larger than the card: the card is what a phone carries (the full copy is for the website's dialog).
  return photo.card_url ?? photo.thumb_url ?? photo.url;
}
