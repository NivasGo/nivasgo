"use server";

import { problemCode, reportProblem, requestErasure } from "@nivasgo/api-client";
import { WEB_SESSION, sessionClient } from "@nivasgo/web-session";
import { revalidatePath } from "next/cache";

export type Result = { ok: true } | { ok: false; code: string };

/** Ask NivasGo to erase my account (a platform admin checks and carries it out within 30 days). */
export async function requestErasureAction(reason: string): Promise<Result> {
  const { error } = await requestErasure({
    client: await sessionClient(WEB_SESSION),
    body: { kind: "erasure", reason: reason.trim().slice(0, 500) || null },
  });
  if (error) return { ok: false, code: problemCode(error) };
  revalidatePath("/account");
  return { ok: true };
}

/** Report a problem with one of my bookings; support answers on the bookings page and by SMS. */
export async function reportProblemAction(
  bookingId: string,
  kind: "booking_amount" | "refund" | "listing_mismatch" | "conduct" | "other",
  description: string,
): Promise<Result> {
  const { error } = await reportProblem({
    client: await sessionClient(WEB_SESSION),
    path: { booking_id: bookingId },
    body: { kind, description: description.trim() },
  });
  if (error) return { ok: false, code: problemCode(error) };
  revalidatePath("/bookings");
  return { ok: true };
}
