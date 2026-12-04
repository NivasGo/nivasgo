"use server";

import {
  getPayLink,
  payBookingAmount,
  paymentStatus,
  problemCode,
  simulatedComplete,
  startLinkPayment,
  type PayLink,
  type PaymentStart,
  type PaymentStatus,
} from "@nivasgo/api-client";
import { revalidatePath } from "next/cache";
import { withSession } from "@/lib/api-actions";
import { liveClient } from "@/lib/api";

export type Result<T> = { ok: true; data: T } | { ok: false; code: string };

const UUID = /^[0-9a-f-]{36}$/i;
const REFERENCE = /^ng_[0-9a-f]{24}$/;
const TOKEN = /^[A-Za-z0-9_-]{16,64}$/;

/** Tenant: open the gateway for the booking amount of an accepted booking. */
export async function payBookingAction(bookingId: string): Promise<Result<PaymentStart>> {
  if (!UUID.test(bookingId)) return { ok: false, code: "validation_failed" };
  return withSession(async (client) => {
    const { data, error } = await payBookingAmount({ client, path: { booking_id: bookingId } });
    return data ? { ok: true as const, data } : { ok: false as const, code: problemCode(error) };
  });
}

/** Resident with a pay link (no login): open the gateway for the link's amount. */
export async function startLinkAction(token: string): Promise<Result<PaymentStart>> {
  if (!TOKEN.test(token)) return { ok: false, code: "pay_link_not_found" };
  try {
    const { data, error } = await startLinkPayment({ client: await liveClient(), path: { token } });
    return data ? { ok: true, data } : { ok: false, code: problemCode(error) };
  } catch {
    return { ok: false, code: "network_error" };
  }
}

export async function statusAction(reference: string): Promise<Result<PaymentStatus>> {
  if (!REFERENCE.test(reference)) return { ok: false, code: "payment_not_found" };
  try {
    const { data, error } = await paymentStatus({
      client: await liveClient(),
      path: { reference },
    });
    return data ? { ok: true, data } : { ok: false, code: problemCode(error) };
  } catch {
    return { ok: false, code: "network_error" };
  }
}

export async function linkAction(token: string): Promise<Result<PayLink>> {
  if (!TOKEN.test(token)) return { ok: false, code: "pay_link_not_found" };
  const { data, error } = await getPayLink({ client: await liveClient(), path: { token } });
  return data ? { ok: true, data } : { ok: false, code: problemCode(error) };
}

/** The simulated gateway's Pay / Fail buttons (development and tests; the API refuses in production). */
export async function simulatedOutcomeAction(
  reference: string,
  outcome: "success" | "failure",
): Promise<Result<null>> {
  if (!REFERENCE.test(reference)) return { ok: false, code: "payment_not_found" };
  const { data, error } = await simulatedComplete({
    client: await liveClient(),
    path: { reference },
    body: { outcome },
  });
  revalidatePath("/bookings");
  return data ? { ok: true, data: null } : { ok: false, code: problemCode(error) };
}
