import { downscaledSize } from "@nivasgo/photo-edit";
import * as ImageManipulator from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";
import type { NewSource } from "@/photo-editor-core";

/** Photos picked and prepared for the editor; the editor screen reads them (a route can't carry files). */
let draft: NewSource[] = [];
export const setPhotoDraft = (photos: NewSource[]) => {
  draft = photos;
};
export const getPhotoDraft = (): NewSource[] => draft;
export const clearPhotoDraft = () => {
  draft = [];
};

/**
 * Lets the owner pick up to `limit` photos from the library and makes each one ready to upload: sized by
 * `downscaledSize` (its 4:3 crop at most 2400 px wide, as the server master), upright, as JPEG, with no location or
 * camera data. Returns `[]` when the owner cancels.
 */
export async function pickPhotos(limit: number): Promise<NewSource[]> {
  const r = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ["images"],
    allowsMultipleSelection: true,
    selectionLimit: Math.max(1, limit),
    quality: 1,
    exif: false,
  });
  if (r.canceled) return [];
  const out: NewSource[] = [];
  for (const a of r.assets.slice(0, limit)) {
    const target = downscaledSize({ width: a.width, height: a.height });
    const ctx = ImageManipulator.ImageManipulator.manipulate(a.uri);
    const rendered = await (
      target.width !== a.width ? ctx.resize({ width: target.width }) : ctx
    ).renderAsync();
    const done = await rendered.saveAsync({
      compress: 0.92,
      format: ImageManipulator.SaveFormat.JPEG,
    });
    ctx.release();
    rendered.release();
    out.push({ kind: "new", uri: done.uri, width: done.width, height: done.height });
  }
  return out;
}
