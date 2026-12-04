"use server";

import {
  confirmAppWaitlist,
  createSupportTicket,
  joinAppWaitlist,
  problemCode,
} from "@nivasgo/api-client";
import { WEB_SESSION, currentUser, sessionClient } from "@nivasgo/web-session";
import { liveClient } from "@/lib/api";

type Topic = "booking" | "payment" | "safety" | "listing" | "account" | "other" | "grievance";
type Language = "en" | "te" | "hi";
/** Where the acknowledgement went: email (if given), SMS (logged in, verified mobile), or only on screen. */
export type Sent =
  { ok: true; ref: string; ackBy: "email" | "sms" | "screen" } | { ok: false; code: string };

/** "Mobile number or email" in one field: an email, or a 10-digit Indian mobile number. */
function contactOf(raw: string): { phone?: string; email?: string } | null {
  const v = raw.trim();
  if (v.includes("@")) return /^[^@\s]{1,64}@[^@\s]+\.[^@\s]{2,}$/.test(v) ? { email: v } : null;
  const digits = v.replace(/\D/g, "").replace(/^91(?=\d{10}$)/, "");
  return /^[6-9]\d{9}$/.test(digits) ? { phone: `+91${digits}` } : null;
}

/**
 * Write to us / the grievance form: creates a ticket; the reply is the ticket number only. Sent with the
 * visitor's session (a logged-in person needs no Turnstile and can get the SMS) and their IP (per-IP limits).
 */
export async function sendTicket(form: {
  name: string;
  contact: string;
  topic: Topic;
  bookingRef: string;
  message: string;
  language: Language;
  turnstileToken: string | null;
}): Promise<Sent> {
  const contact = contactOf(form.contact);
  if (!contact) return { ok: false, code: "contact_required" };
  try {
    const user = await currentUser(WEB_SESSION);
    const { data, error } = await createSupportTicket({
      client: await sessionClient(WEB_SESSION),
      body: {
        ...contact,
        name: form.name.trim(),
        topic: form.topic,
        booking_ref: form.bookingRef.trim() || null,
        message: form.message.trim(),
        language: form.language,
        turnstile_token: form.turnstileToken,
      },
    });
    if (!data) return { ok: false, code: problemCode(error) };
    return { ok: true, ref: data.ref, ackBy: contact.email ? "email" : user ? "sms" : "screen" };
  } catch {
    return { ok: false, code: "network_error" };
  }
}

export type Joined =
  { ok: true; confirmBy: "email_link" | "sms_code"; phone?: string } | { ok: false; code: string };

/** "Tell me when it's ready" on /app: step 1 (double opt-in: a link by email, or a code by SMS). */
export async function joinWaitlist(
  raw: string,
  language: Language,
  turnstileToken: string | null,
): Promise<Joined> {
  const contact = contactOf(raw);
  if (!contact) return { ok: false, code: "contact_required" };
  try {
    const { data, error } = await joinAppWaitlist({
      client: await liveClient(),
      body: { ...contact, language, turnstile_token: turnstileToken },
    });
    return data
      ? { ok: true, confirmBy: data.confirm_by, phone: contact.phone }
      : { ok: false, code: problemCode(error) };
  } catch {
    return { ok: false, code: "network_error" };
  }
}

/** Step 2: the SMS code, or the email link's token (from /app/confirm). */
export async function confirmWaitlist(
  by: { phone: string; code: string } | { token: string },
): Promise<{ ok: true } | { ok: false; code: string }> {
  try {
    const { data, error } = await confirmAppWaitlist({ client: await liveClient(), body: by });
    return data ? { ok: true } : { ok: false, code: problemCode(error) };
  } catch {
    return { ok: false, code: "network_error" };
  }
}
