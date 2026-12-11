import { downscaledSize } from "@nivasgo/photo-edit";

/** A picked photo, ready to upload: the same picture sized by `downscaledSize` (its 4:3 crop at most 2400 px wide), and how dark it is. */
export type PreparedPhoto = { blob: Blob; width: number; height: number; dark: boolean };

/** Mean brightness (0..255) below which a photo is "dark" (the server's rule). */
const DARK_BELOW = 70;

/**
 * Downscales in the browser before upload (the server master uses the same size rule; this saves the owner's data).
 * A photo already within that size is sent as it is. `createImageBitmap` applies the camera's rotation, so the
 * size here is the size the server will work with.
 */
export async function preparePhoto(file: File): Promise<PreparedPhoto> {
  const bitmap = await createImageBitmap(file);
  try {
    const target = downscaledSize({ width: bitmap.width, height: bitmap.height });
    const resize = target.width !== bitmap.width || target.height !== bitmap.height;
    const canvas = new OffscreenCanvas(target.width, target.height);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("canvas");
    ctx.drawImage(bitmap, 0, 0, target.width, target.height);
    const blob = resize ? await canvas.convertToBlob({ type: "image/jpeg", quality: 0.92 }) : file;
    return { blob, ...target, dark: isDark(bitmap) };
  } finally {
    bitmap.close();
  }
}

/** Mean luminance of a 32 px copy (cheap; warning only). */
function isDark(bitmap: ImageBitmap): boolean {
  const k = 32 / Math.max(bitmap.width, bitmap.height);
  const w = Math.max(1, Math.round(bitmap.width * k));
  const h = Math.max(1, Math.round(bitmap.height * k));
  const ctx = new OffscreenCanvas(w, h).getContext("2d");
  if (!ctx) return false;
  ctx.drawImage(bitmap, 0, 0, w, h);
  const px = ctx.getImageData(0, 0, w, h).data;
  let sum = 0;
  for (let i = 0; i < px.length; i += 4)
    sum += 0.299 * px[i]! + 0.587 * px[i + 1]! + 0.114 * px[i + 2]!;
  return sum / (px.length / 4) < DARK_BELOW;
}
