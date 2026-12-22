"use server";

import {
  addBed,
  addCctvCheck,
  addDocument,
  completeTask,
  completeUpload,
  confirmPhotoCrop,
  confirmVacancy,
  createPaymentLink,
  createProperty,
  createRoom,
  createUpload,
  deletePhoto,
  editBed,
  editPhoto,
  editProperty,
  editRoom,
  geocodeAddress,
  giveNotice,
  moveIn,
  moveOut,
  previewMoveOut,
  onboardOwner,
  prepareRentReminder,
  readPhotoMaster,
  problemCode,
  problemCounts,
  publishListing,
  recordOwnMeterReading,
  recordRoomMeterReading,
  recordMeterReadings,
  recordPayment,
  remindPendingRent,
  reverseEntry,
  reviewTransitPoint,
  runBilling,
  revokeRoleGrant,
  setPoliceVerification,
  setVisitHours,
  startMoveInConsent,
  verifyMoveInConsent,
  recordPaperConsent,
  type CreatePropertyData,
  type EditPropertyData,
  type EditsIn,
  type PhotoEditState,
  type MoveInData,
  type MoveOutData,
  type OnboardOwnerData,
  type RentReminder,
  type UploadTicket,
} from "@nivasgo/api-client";
import { WEB_SESSION, currentUser, sessionClient } from "@nivasgo/web-session";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { OWNER_PROPERTY_COOKIE } from "@/lib/owner";

type Label = "room" | "bathroom" | "food" | "building" | "other";
type Purpose =
  | "listing_photo"
  | "compliance_doc"
  | "id_document"
  | "cctv_photo"
  | "deduction_photo"
  | "receipt_photo"
  | "review_photo"
  | "complaint_photo"
  | "consent_form";
export type TicketResult = { ok: true; ticket: UploadTicket } | { ok: false; code: string };
/** `counts`: the numbers of a refusal, e.g. `{ limit, current }` for `plan_limit_*` (docs/adr/0031 §11). */
export type OpResult<T = undefined> =
  { ok: true; data?: T } | { ok: false; code: string; counts?: Record<string, number> };

const fail = (error: unknown): { ok: false; code: string; counts?: Record<string, number> } => {
  const counts = problemCounts(error);
  return counts
    ? { ok: false, code: problemCode(error), counts }
    : { ok: false, code: problemCode(error) };
};

async function client() {
  if (!(await currentUser(WEB_SESSION))) return null;
  return sessionClient(WEB_SESSION);
}

/**
 * "Add this month's rent": the API adds one rent charge per current resident who has none for the month
 * (safe to repeat). The result says how many were added, so a repeat can say "December rent already added".
 */
export async function runBillingAction(
  period: string,
  operatorId: string,
): Promise<OpResult<{ period: string; created: number }>> {
  const c = await client();
  if (!c) return { ok: false, code: "unauthenticated" };
  const { data, error } = await runBilling({
    client: c,
    body: { period },
    headers: { "x-operator-id": operatorId },
  });
  if (!data) return fail(error);
  revalidatePath("/owner", "layout");
  return { ok: true, data: { period: data.period, created: data.charges_created } };
}

/** Step 1 of an upload: a presigned PUT for the browser (file goes straight to storage). */
export async function createUploadAction(input: {
  purpose: Purpose;
  contentType: string;
  size: number;
  propertyId?: string;
  residentId?: string;
  docKind?: string;
}): Promise<TicketResult> {
  const c = await client();
  if (!c) return { ok: false, code: "unauthenticated" };
  const { data, error } = await createUpload({
    client: c,
    body: {
      purpose: input.purpose,
      content_type: input.contentType,
      size_bytes: input.size,
      property_id: input.propertyId ?? null,
      resident_id: input.residentId ?? null,
      doc_kind: input.docKind ?? null,
    },
  });
  return data ? { ok: true, ticket: data } : fail(error);
}

/** Step 3: the API checks the file (and for photos strips EXIF/GPS and converts to WebP). */
/** Finishes an upload; for photos, returns the photo id (review photos are attached by id). */
export async function completeUploadAction(
  uploadId: string,
  label?: Label,
): Promise<OpResult<string | undefined>> {
  const c = await client();
  if (!c) return { ok: false, code: "unauthenticated" };
  const { data, error } = await completeUpload({
    client: c,
    path: { upload_id: uploadId },
    body: label ? { label } : {},
  });
  if (!data) return fail(error);
  revalidatePath("/owner", "layout");
  return { ok: true, data: data.photo?.id };
}

// Kept for the existing photo uploader component.
export async function createPhotoUploadAction(
  propertyId: string,
  contentType: string,
  size: number,
) {
  return createUploadAction({ purpose: "listing_photo", contentType, size, propertyId });
}
export async function completePhotoUploadAction(uploadId: string, label: Label) {
  return completeUploadAction(uploadId, label);
}

export type OwnerOp =
  | { op: "confirm_vacancy"; propertyId: string }
  | { op: "remind"; propertyId: string }
  | { op: "edit_property"; propertyId: string; body: EditPropertyData["body"] }
  | { op: "publish"; propertyId: string; listed: boolean }
  | {
      op: "review_transit";
      propertyId: string;
      landmarkId: string;
      status: "confirmed" | "hidden";
    }
  | {
      op: "visit_hours";
      propertyId: string;
      hours: { weekday: number; starts: string; ends: string }[];
    }
  | {
      op: "add_room";
      propertyId: string;
      body: {
        label: string;
        floor: number;
        sharing: number;
        ac: boolean;
        attached_bath: boolean;
        monthly_rent_paise: number;
      };
      depositPaise?: number | null;
    }
  | { op: "edit_room"; roomId: string; body: Record<string, unknown> }
  | { op: "add_bed"; roomId: string; label: string }
  | { op: "bed_active"; bedId: string; active: boolean }
  | { op: "notice"; stayId: string; date: string }
  | { op: "police"; stayId: string; status: "not_started" | "submitted" | "verified" | "rejected" }
  | { op: "photo"; photoId: string; label?: Label; sortOrder?: number }
  | { op: "delete_photo"; photoId: string }
  | {
      op: "add_document";
      propertyId: string;
      body: {
        doc_type: string;
        doc_number: string;
        issued_on: string;
        expires_on?: string | null;
        upload_id: string;
      };
    }
  | { op: "cctv"; propertyId: string; total: number; working: number; uploadId: string }
  | { op: "revoke"; grantId: string; reason: string }
  | { op: "send_link"; stayId: string; purpose: "rent" | "deposit" }
  | {
      op: "record_payment";
      stayId: string;
      amountPaise: number;
      method: "upi" | "cash" | "bank" | "card";
      ref: string | null;
    }
  | { op: "bill_run"; period: string; operatorId: string }
  | { op: "reverse"; entryId: number; reason: string }
  | { op: "task_done"; taskId: string };

/** Every owner-console change goes through here; the API checks scope and roles and audits it. */
export async function ownerOp(a: OwnerOp): Promise<OpResult> {
  const c = await client();
  if (!c) return { ok: false, code: "unauthenticated" };
  let r: { data?: unknown; error?: unknown };
  switch (a.op) {
    case "confirm_vacancy":
      r = await confirmVacancy({ client: c, path: { property_id: a.propertyId } });
      break;
    case "remind":
      r = await remindPendingRent({ client: c, body: { property_id: a.propertyId } });
      break;
    case "edit_property":
      r = await editProperty({ client: c, path: { property_id: a.propertyId }, body: a.body });
      break;
    case "review_transit":
      r = await reviewTransitPoint({
        client: c,
        path: { property_id: a.propertyId, landmark_id: a.landmarkId },
        body: { status: a.status },
      });
      break;
    case "publish":
      r = await publishListing({
        client: c,
        path: { property_id: a.propertyId },
        query: { listed: a.listed },
      });
      if (r.data && (r.data as { missing: string[] }).missing.length) {
        return { ok: false, code: `missing_${(r.data as { missing: string[] }).missing[0]}` };
      }
      break;
    case "visit_hours":
      r = await setVisitHours({
        client: c,
        path: { property_id: a.propertyId },
        body: { hours: a.hours },
      });
      break;
    case "add_room": {
      r = await createRoom({ client: c, path: { property_id: a.propertyId }, body: a.body });
      const room = r.data as { id?: string } | undefined;
      if (room?.id && a.depositPaise != null) {
        await editRoom({
          client: c,
          path: { room_id: room.id },
          body: { deposit_paise: a.depositPaise },
        });
      }
      break;
    }
    case "edit_room":
      r = await editRoom({ client: c, path: { room_id: a.roomId }, body: a.body });
      break;
    case "add_bed":
      r = await addBed({ client: c, path: { room_id: a.roomId }, body: { label: a.label } });
      break;
    case "bed_active":
      r = await editBed({ client: c, path: { bed_id: a.bedId }, body: { active: a.active } });
      break;
    case "notice":
      r = await giveNotice({
        client: c,
        path: { stay_id: a.stayId },
        body: { expected_move_out_date: a.date },
      });
      break;
    case "police":
      r = await setPoliceVerification({
        client: c,
        path: { stay_id: a.stayId },
        body: { status: a.status },
      });
      break;
    case "photo":
      r = await editPhoto({
        client: c,
        path: { photo_id: a.photoId },
        body: { label: a.label ?? null, sort_order: a.sortOrder ?? null },
      });
      break;
    case "delete_photo":
      r = await deletePhoto({ client: c, path: { photo_id: a.photoId } });
      break;
    case "add_document":
      r = await addDocument({
        client: c,
        path: { property_id: a.propertyId },
        body: a.body as Parameters<typeof addDocument>[0]["body"],
      });
      break;
    case "cctv":
      r = await addCctvCheck({
        client: c,
        path: { property_id: a.propertyId },
        body: { cameras_total: a.total, cameras_working: a.working, upload_id: a.uploadId },
      });
      break;
    case "send_link":
      r = await createPaymentLink({
        client: c,
        path: { stay_id: a.stayId },
        body: { purpose: a.purpose, send: true },
      });
      break;
    case "record_payment":
      r = await recordPayment({
        client: c,
        body: {
          stay_id: a.stayId,
          amount_paise: a.amountPaise,
          method: a.method,
          external_ref: a.ref,
        },
      });
      break;
    case "bill_run":
      r = await runBilling({
        client: c,
        body: { period: a.period },
        headers: { "x-operator-id": a.operatorId },
      });
      break;
    case "reverse":
      r = await reverseEntry({
        client: c,
        path: { entry_id: a.entryId },
        body: { reason: a.reason },
      });
      break;
    case "task_done":
      r = await completeTask({ client: c, path: { task_id: a.taskId } });
      break;
    case "revoke":
      r = await revokeRoleGrant({
        client: c,
        path: { grant_id: a.grantId },
        body: { reason: a.reason },
      });
      break;
  }
  if (!r.data) return fail(r.error);
  revalidatePath("/owner", "layout");
  return { ok: true };
}

export async function geocodeAction(propertyId: string, address: string) {
  const c = await client();
  if (!c) return [];
  const { data } = await geocodeAddress({
    client: c,
    path: { property_id: propertyId },
    body: { address },
  });
  return data ?? [];
}

export async function startConsentAction(
  propertyId: string,
  phone: string,
  language: "en" | "te" | "hi",
) {
  const c = await client();
  if (!c) return { ok: false as const, code: "unauthenticated" };
  const { data, error } = await startMoveInConsent({
    client: c,
    body: { property_id: propertyId, phone, language },
  });
  return data ? { ok: true as const, challengeId: data.challenge_id } : fail(error);
}

export async function verifyConsentAction(challengeId: string, code: string): Promise<OpResult> {
  const c = await client();
  if (!c) return { ok: false, code: "unauthenticated" };
  const { data, error } = await verifyMoveInConsent({
    client: c,
    path: { challenge_id: challengeId },
    body: { code },
  });
  return data ? { ok: true } : fail(error);
}

/** "Consent given on paper" after move-in: the signed form's upload (purpose consent_form) on a pending resident. */
export async function recordPaperConsentAction(
  stayId: string,
  uploadId: string,
): Promise<OpResult> {
  const c = await client();
  if (!c) return { ok: false, code: "unauthenticated" };
  const { data, error } = await recordPaperConsent({
    client: c,
    path: { stay_id: stayId },
    body: { upload_id: uploadId },
  });
  if (!data) return fail(error);
  revalidatePath("/owner/residents");
  return { ok: true };
}

export async function moveInAction(body: MoveInData["body"]): Promise<OpResult<string>> {
  const c = await client();
  if (!c) return { ok: false, code: "unauthenticated" };
  const { data, error } = await moveIn({ client: c, body });
  if (!data) return fail(error);
  revalidatePath("/owner", "layout");
  return { ok: true, data: data.id };
}

export async function moveOutAction(stayId: string, body: MoveOutData["body"]): Promise<OpResult> {
  const c = await client();
  if (!c) return { ok: false, code: "unauthenticated" };
  const { data, error } = await moveOut({ client: c, path: { stay_id: stayId }, body });
  if (!data) return fail(error);
  revalidatePath("/owner", "layout");
  return { ok: true };
}

/** Pending rent if the move-out is recorded on `date`: the last period prorated like the first (API preview). */
export async function moveOutPreviewAction(
  stayId: string,
  date: string,
): Promise<OpResult<number>> {
  const c = await client();
  if (!c) return { ok: false, code: "unauthenticated" };
  const { data, error } = await previewMoveOut({
    client: c,
    path: { stay_id: stayId },
    query: { move_out_date: date },
  });
  return data ? { ok: true, data: data.pending_rent_paise } : fail(error);
}

/**
 * What one "Remind" needs (Srini, owner walk fixes 2026-12-07): the resident's mobile, first name, language, the
 * Pending rent and, with online payment on, their pay link. The text is composed in the browser and opened on
 * wa.me from the owner's own WhatsApp; NivasGo sends and logs no message text.
 */
export async function rentReminderAction(stayId: string): Promise<OpResult<RentReminder>> {
  const c = await client();
  if (!c) return { ok: false, code: "unauthenticated" };
  const { data, error } = await prepareRentReminder({ client: c, path: { stay_id: stayId } });
  return data ? { ok: true, data } : fail(error);
}

/** Creates the operator and first PG, then goes straight to the rooms page (server-side redirect). */
export async function onboardAction(body: OnboardOwnerData["body"]): Promise<OpResult> {
  const c = await client();
  if (!c) return { ok: false, code: "unauthenticated" };
  const { data, error } = await onboardOwner({ client: c, body });
  if (!data) return fail(error);
  // Same preference cookie the PG switcher writes (a PG id, not a secret).
  (await cookies()).set(OWNER_PROPERTY_COOKIE, data.property_id, {
    path: "/",
    sameSite: "lax",
    maxAge: 31_536_000,
  });
  redirect("/owner/rooms?welcome=1");
}

/**
 * Add property (owner console): another property for the owner's business, within the plan's limit (a refusal
 * comes back as `plan_limit_properties` with its counts). Then the console switches to it and opens Rooms & rent.
 */
export async function addPropertyAction(
  operatorId: string,
  body: CreatePropertyData["body"],
): Promise<OpResult> {
  const c = await client();
  if (!c) return { ok: false, code: "unauthenticated" };
  const { data, error } = await createProperty({
    client: c,
    body,
    headers: { "x-operator-id": operatorId },
  });
  if (!data) return fail(error);
  (await cookies()).set(OWNER_PROPERTY_COOKIE, data.id, {
    path: "/",
    sameSite: "lax",
    maxAge: 31_536_000,
  });
  revalidatePath("/owner", "layout");
  redirect("/owner/rooms");
}

/** What the editors need back after a photo save or a "Looks good". */
export type PhotoSaved = { id: string; status: string; edit: PhotoEditState };

/** The private master for the editor preview (short-lived link; the API checks and audits the read). */
export async function photoMasterAction(
  photoId: string,
): Promise<OpResult<{ url: string; width: number; height: number }>> {
  const c = await client();
  if (!c) return { ok: false, code: "unauthenticated" };
  const { data, error } = await readPhotoMaster({ client: c, path: { photo_id: photoId } });
  if (!data) return fail(error);
  return { ok: true, data: { url: data.url, width: data.width, height: data.height } };
}

/** Saves picture edits (parameters only; the server renders) and optionally the label and cover position. */
export async function savePhotoEditsAction(
  photoId: string,
  body: { edits: EditsIn; label?: Label; sortOrder?: number },
): Promise<OpResult<PhotoSaved>> {
  const c = await client();
  if (!c) return { ok: false, code: "unauthenticated" };
  const { data, error } = await editPhoto({
    client: c,
    path: { photo_id: photoId },
    // Only what changes: the API sets every field that is present, null included.
    body: {
      edits: body.edits,
      ...(body.label ? { label: body.label } : {}),
      ...(body.sortOrder != null ? { sort_order: body.sortOrder } : {}),
    },
  });
  if (!data) return fail(error);
  revalidatePath("/owner", "layout");
  return { ok: true, data };
}

/** "Looks good": the owner accepts the automatic crop as it is. */
export async function confirmCropAction(photoId: string): Promise<OpResult<PhotoSaved>> {
  const c = await client();
  if (!c) return { ok: false, code: "unauthenticated" };
  const { data, error } = await confirmPhotoCrop({ client: c, path: { photo_id: photoId } });
  if (!data) return fail(error);
  revalidatePath("/owner", "layout");
  return { ok: true, data };
}

/**
 * One meter reading: the room's meter (`roomId`) or a resident's own meter (`stayId`). With `reason` it corrects
 * this month's (the latest) reading. Answers whether the reading was unusually high (a warning, not a refusal).
 */
export async function recordMeterReadingAction(input: {
  roomId?: string;
  stayId?: string;
  reading: number;
  reason?: string;
}): Promise<OpResult<{ unusual: boolean }>> {
  const c = await client();
  if (!c) return { ok: false, code: "unauthenticated" };
  const body = { reading: input.reading, correction_reason: input.reason ?? null };
  const { data, error } = input.roomId
    ? await recordRoomMeterReading({ client: c, path: { room_id: input.roomId }, body })
    : await recordOwnMeterReading({ client: c, path: { stay_id: input.stayId ?? "" }, body });
  if (!data) return fail(error);
  revalidatePath("/owner", "layout");
  return { ok: true, data: { unusual: data.unusual } };
}

/** Many meters' readings: each row is saved or refused on its own. */
export async function recordMeterReadingsAction(input: {
  propertyId: string;
  readings: { room_id?: string; stay_id?: string; reading: number }[];
}): Promise<
  OpResult<{
    saved: { key: string; amountPaise: number; unusual: boolean }[];
    notSaved: { key: string; code: string }[];
  }>
> {
  const c = await client();
  if (!c) return { ok: false, code: "unauthenticated" };
  const { data, error } = await recordMeterReadings({
    client: c,
    path: { property_id: input.propertyId },
    body: { readings: input.readings },
  });
  if (!data) return fail(error);
  revalidatePath("/owner", "layout");
  return {
    ok: true,
    data: {
      saved: data.saved.map((r) => ({
        key: r.kind === "room" ? `room:${r.room_id}` : `own:${r.stay_id}`,
        amountPaise: r.amount_paise,
        unusual: r.unusual,
      })),
      notSaved: data.not_saved.map((n) => ({
        key: n.stay_id ? `own:${n.stay_id}` : `room:${n.room_id}`,
        code: n.code,
      })),
    },
  };
}
