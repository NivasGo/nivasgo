"use server";

import { apiLanguage } from "@nivasgo/i18n";

import {
  problemCode,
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
  deviceId,
  endSession,
  sessionClient,
  storeSession,
  apiClient,
} from "@nivasgo/web-session";
import { redirect } from "next/navigation";
import QRCode from "qrcode";

export type ActionResult =
  { ok: true; next?: string } | { ok: false; code: string; retryAfter?: number };

function normalize(phone: string): string {
  return `+91${phone.replace(/\D/g, "").replace(/^91(?=\d{10}$)/, "")}`;
}

/** Where a privileged user goes next: enrol TOTP, verify TOTP, or the dashboard. */
function nextFor(mfa: MfaState): string {
  if (mfa.qa_off) return "/dashboard";
  if (!mfa.enrolled) return "/mfa/enroll";
  return mfa.satisfied ? "/dashboard" : "/mfa/verify";
}

export async function requestOtpAction(phone: string, language: Locale): Promise<ActionResult> {
  const e164 = normalize(phone);
  if (!/^\+91[6-9]\d{9}$/.test(e164)) return { ok: false, code: "validation_failed" };
  const { error } = await requestOtp({
    client: await apiClient(),
    body: { phone: e164, language: apiLanguage(language) },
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
    client: await apiClient(),
    headers: { "x-device-id": await deviceId(ADMIN_SESSION) },
    body: {
      phone: normalize(phone),
      code,
      client: "admin",
      accept_terms: acceptTerms,
      language: apiLanguage(language),
    },
  });
  // The admin console never creates accounts: an unknown number is refused like any non-admin one.
  if (!data?.auth) {
    return {
      ok: false,
      code: data ? "forbidden" : problemCode(error),
      retryAfter: retryAfter(error),
    };
  }
  await storeSession(ADMIN_SESSION, data.auth);
  return { ok: true, next: nextFor(data.auth.me.mfa) };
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

export async function logoutAction(): Promise<void> {
  await endSession(ADMIN_SESSION);
  redirect("/login");
}
