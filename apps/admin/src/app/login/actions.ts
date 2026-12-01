"use server";

import {
  approvePhoto,
  createApiClient,
  problemCode,
  rejectPhoto,
  requestOtp,
  retryAfter,
  totpConfirm,
  totpEnroll,
  totpVerify,
  verifyOtp,
  type MfaState,
} from "@nivasgo/api-client";
import type { Locale } from "@nivasgo/i18n";
import {
  ADMIN_SESSION,
  apiUrl,
  endSession,
  sessionClient,
  storeSession,
} from "@nivasgo/web-session";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import QRCode from "qrcode";

export type ActionResult =
  { ok: true; next?: string } | { ok: false; code: string; retryAfter?: number };

function normalize(phone: string): string {
  return `+91${phone.replace(/\D/g, "").replace(/^91(?=\d{10}$)/, "")}`;
}

/** Where a privileged user goes next: enrol TOTP, verify TOTP, or the dashboard. */
function nextFor(mfa: MfaState): string {
  if (!mfa.enrolled) return "/mfa/enroll";
  return mfa.satisfied ? "/dashboard" : "/mfa/verify";
}

export async function requestOtpAction(phone: string, language: Locale): Promise<ActionResult> {
  const e164 = normalize(phone);
  if (!/^\+91[6-9]\d{9}$/.test(e164)) return { ok: false, code: "validation_failed" };
  const { error } = await requestOtp({
    client: createApiClient(apiUrl()),
    body: { phone: e164, language },
  });
  return error
    ? { ok: false, code: problemCode(error), retryAfter: retryAfter(error) }
    : { ok: true };
}

export async function verifyOtpAction(
  phone: string,
  code: string,
  acceptTerms: boolean,
  language: Locale,
): Promise<ActionResult> {
  // client "admin": the API refuses accounts without a platform/authority role.
  const { data, error } = await verifyOtp({
    client: createApiClient(apiUrl()),
    body: { phone: normalize(phone), code, client: "admin", accept_terms: acceptTerms, language },
  });
  if (!data) return { ok: false, code: problemCode(error), retryAfter: retryAfter(error) };
  await storeSession(ADMIN_SESSION, data);
  return { ok: true, next: nextFor(data.me.mfa) };
}

export type Enrolment = { ok: true; qr: string; secret: string } | { ok: false; code: string };

export async function startEnrolmentAction(): Promise<Enrolment> {
  const { data, error } = await totpEnroll({ client: await sessionClient(ADMIN_SESSION) });
  if (!data) return { ok: false, code: problemCode(error) };
  // The QR encodes the secret; it is rendered once for this person and never stored or logged.
  const qr = await QRCode.toDataURL(data.otpauth_uri, { margin: 1, width: 220 });
  return { ok: true, qr, secret: data.secret };
}

export type Confirmed = { ok: true; recoveryCodes: string[] } | { ok: false; code: string };

export async function confirmEnrolmentAction(code: string): Promise<Confirmed> {
  const { data, error } = await totpConfirm({
    client: await sessionClient(ADMIN_SESSION),
    body: { code },
  });
  return data
    ? { ok: true, recoveryCodes: data.recovery_codes }
    : { ok: false, code: problemCode(error) };
}

export async function verifyTotpAction(code: string, recovery: boolean): Promise<ActionResult> {
  const { data, error } = await totpVerify({
    client: await sessionClient(ADMIN_SESSION),
    body: recovery ? { recovery_code: code } : { code },
  });
  return data ? { ok: true, next: "/dashboard" } : { ok: false, code: problemCode(error) };
}

export async function approvePhotoAction(photoId: string): Promise<void> {
  await approvePhoto({ client: await sessionClient(ADMIN_SESSION), path: { photo_id: photoId } });
  revalidatePath("/dashboard");
}

export async function rejectPhotoAction(photoId: string, formData: FormData): Promise<void> {
  const reason = String(formData.get("reason") ?? "").trim();
  if (reason.length < 5) return;
  await rejectPhoto({
    client: await sessionClient(ADMIN_SESSION),
    path: { photo_id: photoId },
    body: { reason },
  });
  revalidatePath("/dashboard");
}

export async function logoutAction(): Promise<void> {
  await endSession(ADMIN_SESSION);
  redirect("/login");
}
