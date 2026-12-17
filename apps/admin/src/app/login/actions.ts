"use server";

import {
  passwordLogin,
  problemCode,
  retryAfter,
  totpConfirm,
  totpEnroll,
  totpVerify,
  type MfaState,
} from "@nivasgo/api-client";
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

/** Where a privileged user goes next: enrol TOTP, verify TOTP, or the dashboard. */
function nextFor(mfa: MfaState): string {
  if (mfa.qa_off) return "/dashboard";
  if (!mfa.enrolled) return "/mfa/enroll";
  return mfa.satisfied ? "/dashboard" : "/mfa/verify";
}

/**
 * Email + password, the admin console's only way in (docs/adr/0036 §3). The API answers the same 401 login_failed
 * for any wrong part, and 403 forbidden for an account without a platform or authority role. Never logged.
 */
export async function passwordLoginAction(
  email: string,
  password: string,
  turnstileToken: string | null,
): Promise<ActionResult> {
  const e = email.trim().toLowerCase();
  if (!/^[^@\s]{1,64}@[^@\s]+\.[^@\s]{2,}$/.test(e) || !password) {
    return { ok: false, code: "login_failed" };
  }
  const { data, error } = await passwordLogin({
    client: await apiClient(),
    headers: { "x-device-id": await deviceId(ADMIN_SESSION) },
    body: { email: e, password, client: "admin", turnstile_token: turnstileToken },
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

export async function logoutAction(): Promise<void> {
  await endSession(ADMIN_SESSION);
  redirect("/login");
}
