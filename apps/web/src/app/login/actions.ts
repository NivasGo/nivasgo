"use server";

import {
  createApiClient,
  finishSignup,
  logout,
  problemCode,
  requestBooking,
  requestOtp,
  requestVisit,
  retryAfter,
  verifyEmailLink,
  verifyOtp,
  type AuthResult,
  type BookingIn,
  type VisitIn,
} from "@nivasgo/api-client";
import type { Locale } from "@nivasgo/i18n";
import { WEB_SESSION, apiUrl, endSession, storeSession } from "@nivasgo/web-session";
import { redirect } from "next/navigation";

/**
 * Log in, sign up, finish creating an account, and guest requests (docs/adr/0022). Codes go to a
 * mobile number or an email; there are no passwords. Tokens never reach browser JavaScript: they are
 * stored as httpOnly cookies here, or (guest requests) used once on the server and the session ended.
 */

export type Target = { phone: string } | { email: string };
export type Profile = { name: string; email?: string };
export type ActionResult =
  | { ok: true; next?: string }
  | {
      ok: true;
      finish: { token: string; verified: "phone" | "email"; needs: ("name" | "phone")[] };
    }
  | { ok: false; code: string; retryAfter?: number };

const phonePattern = /^\+91[6-9]\d{9}$/;
const emailPattern = /^[^@\s]{1,64}@[^@\s]+\.[^@\s]{2,}$/;

function normalizePhone(phone: string): string {
  const digits = phone.replace(/\D/g, "").replace(/^91(?=\d{10}$)/, "");
  return `+91${digits}`;
}

/** A valid phone (E.164) or lowercased email, or null. */
function clean(target: Target): Target | null {
  if ("phone" in target) {
    const phone = normalizePhone(target.phone);
    return phonePattern.test(phone) ? { phone } : null;
  }
  const email = target.email.trim().toLowerCase();
  return emailPattern.test(email) && email.length <= 254 ? { email } : null;
}

const api = () => createApiClient(apiUrl());
const fail = (error: unknown) =>
  ({ ok: false, code: problemCode(error), retryAfter: retryAfter(error) }) as const;

function landing(auth: AuthResult): string {
  const operatorRole = auth.me.grants.some((g) => ["owner", "warden", "staff"].includes(g.role));
  return operatorRole ? "/owner" : "/";
}

/** Sends a code. The answer is the same whether or not an account exists. */
export async function sendCodeAction(target: Target, language: Locale): Promise<ActionResult> {
  const t = clean(target);
  if (!t) return { ok: false, code: "validation_failed" };
  const { error } = await requestOtp({ client: api(), body: { ...t, language } });
  return error ? fail(error) : { ok: true };
}

/**
 * Checks the code. With `profile` (sign-up) a new mobile gets an account at once and an existing one
 * just logs in; without it, an identifier with no account goes on to "Finish creating your account".
 */
export async function verifyCodeAction(input: {
  target: Target;
  code: string;
  acceptTerms: boolean;
  language: Locale;
  profile?: Profile;
}): Promise<ActionResult> {
  const t = clean(input.target);
  if (!t || !/^\d{6}$/.test(input.code)) return { ok: false, code: "validation_failed" };
  const profile = input.profile
    ? { name: input.profile.name.trim(), email: input.profile.email?.trim() || null }
    : null;
  const { data, error } = await verifyOtp({
    client: api(),
    body: {
      ...t,
      code: input.code,
      client: "web",
      accept_terms: input.acceptTerms,
      language: input.language,
      profile,
    },
  });
  if (!data) return fail(error);
  if (data.auth) {
    await storeSession(WEB_SESSION, data.auth);
    return { ok: true, next: landing(data.auth) };
  }
  if (data.signup) {
    return {
      ok: true,
      finish: {
        token: data.signup.signup_token,
        verified: data.signup.verified,
        needs: data.signup.needs,
      },
    };
  }
  return { ok: false, code: "generic" };
}

/** "Finish creating your account": a name; a mobile + its code when it started from an email. */
export async function finishAccountAction(input: {
  token: string;
  name: string;
  email?: string;
  phone?: string;
  phoneCode?: string;
  acceptTerms: boolean;
  language: Locale;
}): Promise<ActionResult> {
  const phone = input.phone ? normalizePhone(input.phone) : undefined;
  if (phone && !phonePattern.test(phone)) return { ok: false, code: "validation_failed" };
  const { data, error } = await finishSignup({
    client: api(),
    body: {
      signup_token: input.token,
      name: input.name.trim(),
      client: "web",
      language: input.language,
      accept_terms: input.acceptTerms,
      email: input.email?.trim().toLowerCase() || null,
      phone: phone ?? null,
      phone_code: input.phoneCode || null,
    },
  });
  if (!data) return fail(error);
  await storeSession(WEB_SESSION, data);
  return { ok: true, next: landing(data) };
}

export type GuestResult = { ok: true; last4: string } | { ok: false; code: string };

/**
 * A guest's Schedule visit / Request to book: the mobile is verified with its code, the account is
 * created (or the existing one for that number is used), the request is sent, and the session ends at
 * once. The requests stay with the number; logging in with it later shows them.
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
  const email = input.email.trim().toLowerCase();
  if (!phonePattern.test(phone) || !emailPattern.test(email) || input.name.trim().length < 2) {
    return { ok: false, code: "validation_failed" };
  }
  const verified = await verifyOtp({
    client: api(),
    body: {
      phone,
      code: input.code,
      client: "web",
      accept_terms: input.acceptTerms,
      language: input.language,
      profile: { name: input.name.trim(), email },
    },
  });
  const auth = verified.data?.auth;
  if (!auth) return { ok: false, code: verified.data ? "generic" : problemCode(verified.error) };
  const client = createApiClient(apiUrl(), undefined, auth.access_token);
  try {
    const sent =
      "visit" in input.request
        ? await requestVisit({ client, body: input.request.visit })
        : await requestBooking({ client, body: input.request.booking });
    if (!sent.data) return { ok: false, code: problemCode(sent.error) };
    return { ok: true, last4: phone.slice(-4) };
  } finally {
    await logout({ client }); // a guest keeps no session
  }
}

/** The link in a "verify your email" message. */
export async function verifyEmailLinkAction(
  token: string,
): Promise<{ ok: boolean; code?: string }> {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) return { ok: false, code: "link_invalid" };
  const { data, error } = await verifyEmailLink({ client: api(), body: { token } });
  return data ? { ok: true } : { ok: false, code: problemCode(error) };
}

export async function logoutAction(): Promise<void> {
  await endSession(WEB_SESSION);
  redirect("/");
}
