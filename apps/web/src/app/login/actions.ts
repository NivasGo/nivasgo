"use server";

import { apiLanguage } from "@nivasgo/i18n";

import {
  dismissPasswordPrompt,
  finishSignup,
  forgotPassword,
  issuePasswordTicket,
  logout,
  passwordLogin,
  problemCode,
  requestBooking,
  requestOtp,
  requestVisit,
  resetPassword,
  resetPasswordWithCode,
  retryAfter,
  setPasswordWithTicket,
  verifyEmailLink,
  verifyOtp,
  type AuthResult,
  type BookingIn,
  type VisitIn,
} from "@nivasgo/api-client";
import type { Locale } from "@nivasgo/i18n";
import {
  WEB_SESSION,
  apiClient,
  deviceId,
  endSession,
  sessionClient,
  storeSession,
} from "@nivasgo/web-session";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

/**
 * Log in (mobile code, or email + password), sign up, finish creating an account, forgot/reset password
 * and guest requests (docs/adr/0022). Tokens never reach browser JavaScript: they are stored as httpOnly
 * cookies here, or (guest requests) used once on the server and the session ended. Passwords are passed
 * straight to the API and never logged or kept.
 */

export type Profile = { name: string; email?: string; password?: string };
export type ActionResult =
  | { ok: true; next?: string }
  | { ok: true; finish: { token: string } }
  | { ok: false; code: string; retryAfter?: number };

const phonePattern = /^\+91[6-9]\d{9}$/;
const emailPattern = /^[^@\s]{1,64}@[^@\s]+\.[^@\s]{2,}$/;

function normalizePhone(phone: string): string {
  const digits = phone.replace(/\D/g, "").replace(/^91(?=\d{10}$)/, "");
  return `+91${digits}`;
}

const cleanEmail = (email: string) => email.trim().toLowerCase();
const api = () => apiClient();
/** This browser's device id for "New device logged in" notices (httpOnly cookie, never page scripts). */
const device = async () => ({ "x-device-id": await deviceId(WEB_SESSION) });
const fail = (error: unknown) =>
  ({ ok: false, code: problemCode(error), retryAfter: retryAfter(error) }) as const;

function landing(auth: AuthResult): string {
  const operatorRole = auth.me.grants.some((g) => ["owner", "warden", "staff"].includes(g.role));
  if (operatorRole && auth.me.mfa.required && !auth.me.mfa.satisfied) return "/owner/verify";
  return operatorRole ? "/owner" : "/";
}

/** Sends a code to a mobile. The answer is the same whether or not an account exists. */
export async function sendCodeAction(phone: string, language: Locale): Promise<ActionResult> {
  const e164 = normalizePhone(phone);
  if (!phonePattern.test(e164)) return { ok: false, code: "validation_failed" };
  const { error } = await requestOtp({
    client: await api(),
    body: { phone: e164, language: apiLanguage(language) },
  });
  return error ? fail(error) : { ok: true };
}

/**
 * Checks the mobile code. With `profile` (sign-up) a new number gets an account at once and an existing
 * one just logs in; without it, a number with no account goes on to "Finish creating your account".
 */
export async function verifyCodeAction(input: {
  phone: string;
  code: string;
  acceptTerms: boolean;
  language: Locale;
  profile?: Profile;
}): Promise<ActionResult> {
  const phone = normalizePhone(input.phone);
  if (!phonePattern.test(phone) || !/^\d{6}$/.test(input.code)) {
    return { ok: false, code: "validation_failed" };
  }
  const profile = input.profile
    ? {
        name: input.profile.name.trim(),
        email: input.profile.email ? cleanEmail(input.profile.email) : null,
        // A password logs in with the mobile from then on (owners always set one; tenants may skip).
        password: input.profile.password || null,
        purpose: "signup" as const,
      }
    : null;
  const { data, error } = await verifyOtp({
    client: await api(),
    headers: await device(),
    body: {
      phone,
      code: input.code,
      client: "web",
      accept_terms: input.acceptTerms,
      language: apiLanguage(input.language),
      profile,
    },
  });
  if (!data) return fail(error);
  if (data.auth) {
    await storeSession(WEB_SESSION, data.auth);
    return { ok: true, next: landing(data.auth) };
  }
  if (data.signup) return { ok: true, finish: { token: data.signup.signup_token } };
  return { ok: false, code: "generic" };
}

/**
 * Mobile + password (the Mobile tab) or email + password (the Email tab). Anything wrong is the same
 * "Mobile number or password is incorrect" / "Email or password is incorrect". Sends no SMS.
 */
export async function passwordLoginAction(
  id: { phone: string } | { email: string },
  password: string,
): Promise<ActionResult> {
  const phone = "phone" in id ? normalizePhone(id.phone) : null;
  const email = "email" in id ? cleanEmail(id.email) : null;
  const valid = phone ? phonePattern.test(phone) : !!email && emailPattern.test(email);
  if (!valid || !password) return { ok: false, code: "login_failed" };
  const ident = phone ? { phone } : { email };
  const { data, error } = await passwordLogin({
    client: await api(),
    headers: await device(),
    body: { ...ident, password, client: "web" },
  });
  if (!data) return fail(error);
  await storeSession(WEB_SESSION, data);
  return { ok: true, next: landing(data) };
}

/** "Finish creating your account": a name; an email comes with a password. */
export async function finishAccountAction(input: {
  token: string;
  name: string;
  email?: string;
  password?: string;
  acceptTerms: boolean;
  language: Locale;
}): Promise<ActionResult> {
  const { data, error } = await finishSignup({
    client: await api(),
    headers: await device(),
    body: {
      signup_token: input.token,
      name: input.name.trim(),
      client: "web",
      language: apiLanguage(input.language),
      accept_terms: input.acceptTerms,
      email: input.email ? cleanEmail(input.email) : null,
      password: input.password || null,
    },
  });
  if (!data) return fail(error);
  await storeSession(WEB_SESSION, data);
  return { ok: true, next: landing(data) };
}

/** Always "If there's an account, we've sent a link". */
export async function forgotPasswordAction(email: string): Promise<ActionResult> {
  const e = cleanEmail(email);
  if (!emailPattern.test(e)) return { ok: false, code: "validation_failed" };
  const { error } = await forgotPassword({ client: await api(), body: { email: e } });
  return error ? fail(error) : { ok: true };
}

/** "Forgot password" on the Mobile tab: a reset code to that mobile (the same answer either way). */
export async function forgotByMobileAction(phone: string, language: Locale): Promise<ActionResult> {
  const e164 = normalizePhone(phone);
  if (!phonePattern.test(e164)) return { ok: false, code: "validation_failed" };
  const { error } = await forgotPassword({
    client: await api(),
    body: { phone: e164, language: apiLanguage(language) },
  });
  return error ? fail(error) : { ok: true };
}

/** The reset code + a new password: other devices are logged out, this one is logged in. */
export async function resetByCodeAction(input: {
  phone: string;
  code: string;
  password: string;
}): Promise<ActionResult> {
  const phone = normalizePhone(input.phone);
  if (!phonePattern.test(phone) || !/^\d{6}$/.test(input.code)) {
    return { ok: false, code: "validation_failed" };
  }
  const { data, error } = await resetPasswordWithCode({
    client: await api(),
    headers: await device(),
    body: { phone, code: input.code, password: input.password, client: "web" },
  });
  if (!data) return fail(error);
  await storeSession(WEB_SESSION, data);
  return { ok: true, next: landing(data) };
}

/** "Not now" on "Set a password to log in faster": asked again after 7 days. */
export async function dismissPasswordPromptAction(): Promise<void> {
  await dismissPasswordPrompt({ client: await sessionClient(WEB_SESSION) });
}

export async function resetPasswordAction(token: string, password: string): Promise<ActionResult> {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) return { ok: false, code: "link_invalid" };
  const { error } = await resetPassword({ client: await api(), body: { token, password } });
  return error ? fail(error) : { ok: true };
}

export type GuestResult =
  { ok: true; last4: string; canSetPassword: boolean } | { ok: false; code: string };

/** A guest's one-time ticket to set a first password (httpOnly; never seen by page scripts). */
const GUEST_TICKET = "ng_guest_pw";

/**
 * A guest's Schedule visit / Request to book: the mobile is verified with its code, the account is
 * created (or the existing one for that number is used), the request is sent, and the session ends at
 * once. No password. The requests stay with the number; logging in with it later shows them.
 */
export async function guestRequestAction(input: {
  phone: string;
  code: string;
  name: string;
  email: string;
  acceptTerms: boolean;
  language: Locale;
  request: { visit: VisitIn } | { booking: BookingIn };
}): Promise<GuestResult> {
  const phone = normalizePhone(input.phone);
  const email = cleanEmail(input.email);
  if (!phonePattern.test(phone) || !emailPattern.test(email) || input.name.trim().length < 2) {
    return { ok: false, code: "validation_failed" };
  }
  const verified = await verifyOtp({
    client: await api(),
    headers: await device(),
    body: {
      phone,
      code: input.code,
      client: "web",
      accept_terms: input.acceptTerms,
      language: apiLanguage(input.language),
      profile: { name: input.name.trim(), email, purpose: "guest" },
    },
  });
  const auth = verified.data?.auth;
  if (!auth) return { ok: false, code: verified.data ? "generic" : problemCode(verified.error) };
  const client = await apiClient(auth.access_token);
  try {
    const sent =
      "visit" in input.request
        ? await requestVisit({ client, body: input.request.visit })
        : await requestBooking({ client, body: input.request.booking });
    if (!sent.data) return { ok: false, code: problemCode(sent.error) };
    // "Set a password to track this request": a ticket, since this session ends now.
    const ticket = (await issuePasswordTicket({ client })).data?.ticket ?? null;
    const jar = await cookies();
    if (ticket) {
      jar.set(GUEST_TICKET, ticket, {
        httpOnly: true,
        sameSite: "strict",
        secure: process.env.NODE_ENV === "production",
        path: "/",
        maxAge: 15 * 60,
      });
    } else jar.delete(GUEST_TICKET);
    return { ok: true, last4: phone.slice(-4), canSetPassword: ticket !== null };
  } finally {
    await logout({ client }); // a guest keeps no session
  }
}

/** The guest's first password, with the ticket from their request (used once, then forgotten). */
export async function guestSetPasswordAction(password: string): Promise<ActionResult> {
  const jar = await cookies();
  const ticket = jar.get(GUEST_TICKET)?.value;
  if (!ticket) return { ok: false, code: "link_invalid" };
  const { error } = await setPasswordWithTicket({
    client: await api(),
    body: { ticket, password },
  });
  if (error && problemCode(error).startsWith("password_")) return fail(error); // fix it and retry
  jar.delete(GUEST_TICKET);
  return error ? fail(error) : { ok: true };
}

/** The link in a "verify your email" message. */
export async function verifyEmailLinkAction(
  token: string,
): Promise<{ ok: boolean; code?: string }> {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) return { ok: false, code: "link_invalid" };
  const { data, error } = await verifyEmailLink({ client: await api(), body: { token } });
  return data ? { ok: true } : { ok: false, code: problemCode(error) };
}

export async function logoutAction(): Promise<void> {
  await endSession(WEB_SESSION);
  redirect("/");
}
