"use server";

import {
  problemCode,
  reauthenticate,
  reportProblem,
  requestErasure,
  sendContactCode,
  sendReauthCode,
  setMyPassword,
  verifyContact,
} from "@nivasgo/api-client";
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

export type ContactTarget = { phone: string } | { email: string };

function cleanContact(target: ContactTarget): ContactTarget | null {
  if ("phone" in target) {
    const digits = target.phone.replace(/\D/g, "").replace(/^91(?=\d{10}$)/, "");
    return /^[6-9]\d{9}$/.test(digits) ? { phone: `+91${digits}` } : null;
  }
  const email = target.email.trim().toLowerCase();
  return /^[^@\s]{1,64}@[^@\s]+\.[^@\s]{2,}$/.test(email) ? { email } : null;
}

/**
 * Add or change my mobile or email: a code goes to the new one (nothing changes until verified). Adding an
 * email to an account with no password sets one too ("Add email" asks for it).
 */
export async function sendContactCodeAction(
  target: ContactTarget,
  password?: string,
): Promise<Result> {
  const t = cleanContact(target);
  if (!t) return { ok: false, code: "validation_failed" };
  const { error } = await sendContactCode({
    client: await sessionClient(WEB_SESSION),
    body: { ...t, password: "email" in t && password ? password : null },
  });
  return error ? { ok: false, code: problemCode(error) } : { ok: true };
}

/** "Confirm it's you": a code to the mobile on my account (the API never takes the number from us). */
export async function sendReauthCodeAction(): Promise<Result> {
  const { error } = await sendReauthCode({ client: await sessionClient(WEB_SESSION) });
  return error ? { ok: false, code: problemCode(error) } : { ok: true };
}

/**
 * "Confirm it's you" with my password or that code. For 10 minutes this session may then change the
 * mobile, email or password, or ask for erasure.
 */
export async function reauthAction(
  proof: { password: string } | { phoneCode: string },
): Promise<Result> {
  const { error } = await reauthenticate({
    client: await sessionClient(WEB_SESSION),
    body:
      "password" in proof
        ? { password: proof.password, phone_code: null }
        : { password: null, phone_code: proof.phoneCode },
  });
  return error ? { ok: false, code: problemCode(error) } : { ok: true };
}

/** Set a password, or change it with the current one or a fresh mobile code. Other sessions end. */
export async function setPasswordAction(input: {
  password: string;
  currentPassword?: string;
  phoneCode?: string;
}): Promise<Result> {
  const { error } = await setMyPassword({
    client: await sessionClient(WEB_SESSION),
    body: {
      password: input.password,
      current_password: input.currentPassword || null,
      phone_code: input.phoneCode || null,
    },
  });
  if (error) return { ok: false, code: problemCode(error) };
  revalidatePath("/account");
  return { ok: true };
}

/** Confirm the new mobile or email with its code; the old one is told. */
export async function verifyContactAction(target: ContactTarget, code: string): Promise<Result> {
  const t = cleanContact(target);
  if (!t || !/^\d{6}$/.test(code)) return { ok: false, code: "validation_failed" };
  const { error } = await verifyContact({
    client: await sessionClient(WEB_SESSION),
    body: { ...t, code },
  });
  if (error) return { ok: false, code: problemCode(error) };
  revalidatePath("/account");
  return { ok: true };
}
