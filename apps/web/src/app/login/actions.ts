"use server";

import {
  createApiClient,
  problemCode,
  requestOtp,
  retryAfter,
  verifyOtp,
} from "@nivasgo/api-client";
import type { Locale } from "@nivasgo/i18n";
import { WEB_SESSION, apiUrl, endSession, storeSession } from "@nivasgo/web-session";
import { redirect } from "next/navigation";

export type ActionResult =
  { ok: true; next?: string } | { ok: false; code: string; retryAfter?: number };

const phonePattern = /^\+91[6-9]\d{9}$/;

function normalize(phone: string): string {
  const digits = phone.replace(/\D/g, "").replace(/^91(?=\d{10}$)/, "");
  return `+91${digits}`;
}

export async function requestOtpAction(phone: string, language: Locale): Promise<ActionResult> {
  const e164 = normalize(phone);
  if (!phonePattern.test(e164)) return { ok: false, code: "validation_failed" };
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
  const { data, error } = await verifyOtp({
    client: createApiClient(apiUrl()),
    body: { phone: normalize(phone), code, client: "web", accept_terms: acceptTerms, language },
  });
  if (!data) return { ok: false, code: problemCode(error), retryAfter: retryAfter(error) };
  await storeSession(WEB_SESSION, data);
  const operatorRole = data.me.grants.some((g) => ["owner", "warden", "staff"].includes(g.role));
  return { ok: true, next: operatorRole ? "/owner" : "/" };
}

export async function logoutAction(): Promise<void> {
  await endSession(WEB_SESSION);
  redirect("/");
}
