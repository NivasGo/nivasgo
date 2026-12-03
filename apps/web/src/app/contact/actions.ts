"use server";

import { createSupportTicket, joinAppWaitlist, problemCode } from "@nivasgo/api-client";
import { liveClient } from "@/lib/api";

type Topic = "booking" | "payment" | "safety" | "listing" | "account" | "other" | "grievance";
type Language = "en" | "te" | "hi";
export type Sent = { ok: true; ref: string } | { ok: false; code: string };

/** "Mobile number or email" in one field: an email, or a 10-digit Indian mobile number. */
function contactOf(raw: string): { phone?: string; email?: string } | null {
  const v = raw.trim();
  if (v.includes("@")) return /^[^@\s]{1,64}@[^@\s]+\.[^@\s]{2,}$/.test(v) ? { email: v } : null;
  const digits = v.replace(/\D/g, "").replace(/^91(?=\d{10}$)/, "");
  return /^[6-9]\d{9}$/.test(digits) ? { phone: `+91${digits}` } : null;
}

/** Write to us / the grievance form: creates a ticket; the reply is the ticket number only. */
export async function sendTicket(form: {
  name: string;
  contact: string;
  topic: Topic;
  bookingRef: string;
  message: string;
  language: Language;
}): Promise<Sent> {
  const contact = contactOf(form.contact);
  if (!contact) return { ok: false, code: "contact_required" };
  try {
    const { data, error } = await createSupportTicket({
      client: liveClient(),
      body: {
        ...contact,
        name: form.name.trim(),
        topic: form.topic,
        booking_ref: form.bookingRef.trim() || null,
        message: form.message.trim(),
        language: form.language,
      },
    });
    return data ? { ok: true, ref: data.ref } : { ok: false, code: problemCode(error) };
  } catch {
    return { ok: false, code: "network_error" };
  }
}

/** "Tell me when it's ready" on /app. */
export async function joinWaitlist(
  raw: string,
  language: Language,
): Promise<{ ok: true } | { ok: false; code: string }> {
  const contact = contactOf(raw);
  if (!contact) return { ok: false, code: "contact_required" };
  try {
    const { data, error } = await joinAppWaitlist({
      client: liveClient(),
      body: { ...contact, language },
    });
    return data ? { ok: true } : { ok: false, code: problemCode(error) };
  } catch {
    return { ok: false, code: "network_error" };
  }
}
