"use server";

import { completeUpload, createUpload, problemCode, type UploadTicket } from "@nivasgo/api-client";
import { WEB_SESSION, sessionClient } from "@nivasgo/web-session";
import { revalidatePath } from "next/cache";

type Label = "room" | "bathroom" | "food" | "building" | "other";
export type TicketResult = { ok: true; ticket: UploadTicket } | { ok: false; code: string };
export type CompleteResult = { ok: true } | { ok: false; code: string };

/** Step 1: ask the API for a presigned PUT. The browser then uploads straight to storage. */
export async function createPhotoUploadAction(
  propertyId: string,
  contentType: string,
  size: number,
): Promise<TicketResult> {
  const { data, error } = await createUpload({
    client: await sessionClient(WEB_SESSION),
    body: {
      purpose: "listing_photo",
      content_type: contentType,
      size_bytes: size,
      property_id: propertyId,
    },
  });
  return data ? { ok: true, ticket: data } : { ok: false, code: problemCode(error) };
}

/** Step 3: the API checks the file, strips EXIF/GPS, converts to WebP; status becomes pending. */
export async function completePhotoUploadAction(
  uploadId: string,
  label: Label,
): Promise<CompleteResult> {
  const { data, error } = await completeUpload({
    client: await sessionClient(WEB_SESSION),
    path: { upload_id: uploadId },
    body: { label },
  });
  if (!data) return { ok: false, code: problemCode(error) };
  revalidatePath("/owner");
  return { ok: true };
}
