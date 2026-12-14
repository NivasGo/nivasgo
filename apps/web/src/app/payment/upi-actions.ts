"use server";

import {
  myBookings,
  myUpiPayments,
  payBookingAmountByUpi,
  payDepositByUpi,
  payRentByUpi,
  problemCode,
  reportUpiProblem,
  sayLinkPaid,
  sayUpiPaid,
} from "@nivasgo/api-client";
import { revalidatePath } from "next/cache";
import type { Result } from "@/app/payment/actions";
import { withSession } from "@/lib/api-actions";
import { liveClient } from "@/lib/api";

const UUID = /^[0-9a-f-]{36}$/i;
const BOOKING_REF = /^BK-[2-9A-HJ-NP-Z]{6}$/;
const PAYMENT_REF = /^PY-[2-9A-HJ-NP-Z]{6}$/;

type Started = { ref: string };

/** Tenant: open (or reopen) the Pay by UPI order for the booking amount of an accepted booking. */
export async function startBookingUpiAction(bookingRef: string): Promise<Result<Started>> {
  if (!BOOKING_REF.test(bookingRef)) return { ok: false, code: "booking_not_payable" };
  return withSession(async (client) => {
    const list = await myBookings({ client, query: { limit: 50 } });
    const booking = list.data?.items.find((b) => b.ref === bookingRef);
    if (!booking) return { ok: false as const, code: "booking_not_payable" };
    const { data, error } = await payBookingAmountByUpi({
      client,
      path: { booking_id: booking.id },
    });
    return data
      ? { ok: true as const, data: { ref: data.ref } }
      : { ok: false as const, code: problemCode(error) };
  });
}

/** "Pay again" / "Start again" from an order page: the same kind of payment, a fresh order. */
export async function startAgainAction(orderRef: string): Promise<Result<Started>> {
  if (!PAYMENT_REF.test(orderRef)) return { ok: false, code: "payment_not_found" };
  return withSession(async (client) => {
    const orders = await myUpiPayments({ client });
    const order = orders.data?.items.find((o) => o.ref === orderRef);
    if (!order) return { ok: false as const, code: "payment_not_found" };
    let result;
    if (order.purpose === "booking_amount") {
      const list = await myBookings({ client, query: { limit: 50 } });
      const booking = list.data?.items.find((b) => b.ref === order.booking_ref);
      if (!booking) return { ok: false as const, code: "booking_not_payable" };
      result = await payBookingAmountByUpi({ client, path: { booking_id: booking.id } });
    } else if (order.purpose === "rent") {
      result = await payRentByUpi({ client, body: { stay_ref: order.stay_ref } });
    } else {
      result = await payDepositByUpi({ client, body: { stay_ref: order.stay_ref } });
    }
    return result.data
      ? { ok: true as const, data: { ref: result.data.ref } }
      : { ok: false as const, code: problemCode(result.error) };
  });
}

/** "I've paid", with the 12-digit UPI reference if the payer has it. */
export async function sayPaidAction(paymentId: string, upiRef: string): Promise<Result<Started>> {
  const digits = upiRef.replace(/\s/g, "");
  if (!UUID.test(paymentId)) return { ok: false, code: "payment_not_found" };
  if (digits && !/^[0-9]{12}$/.test(digits)) return { ok: false, code: "validation_failed" };
  return withSession(async (client) => {
    const { data, error } = await sayUpiPaid({
      client,
      body: { payment_id: paymentId, upi_ref: digits || null },
    });
    revalidatePath("/payment/upi/[ref]", "page");
    return data
      ? { ok: true as const, data: { ref: data.ref } }
      : { ok: false as const, code: problemCode(error) };
  });
}

/** "I've paid" from a pay link: no login, the link's token is the proof (only this link's payment). */
export async function sayLinkPaidAction(token: string, upiRef: string): Promise<Result<Started>> {
  const digits = upiRef.replace(/\s/g, "");
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) return { ok: false, code: "pay_link_not_found" };
  if (digits && !/^[0-9]{12}$/.test(digits)) return { ok: false, code: "validation_failed" };
  const { data, error } = await sayLinkPaid({
    client: await liveClient(),
    path: { token },
    body: { upi_ref: digits || null },
  });
  revalidatePath("/pay/[token]/upi", "page");
  return data
    ? { ok: true as const, data: { ref: data.ref } }
    : { ok: false as const, code: problemCode(error) };
}

/** Report a problem with a payment by UPI (the dispute shows next to the payment; support answers there). */
export async function reportUpiProblemAction(
  paymentId: string,
  description: string,
  upiRef: string,
): Promise<Result<null>> {
  const digits = upiRef.replace(/\s/g, "");
  if (!UUID.test(paymentId)) return { ok: false, code: "payment_not_found" };
  if (digits && !/^[0-9]{12}$/.test(digits)) return { ok: false, code: "validation_failed" };
  return withSession(async (client) => {
    const { data, error } = await reportUpiProblem({
      client,
      body: { payment_id: paymentId, description: description.trim(), upi_ref: digits || null },
    });
    revalidatePath("/payment/upi/[ref]", "page");
    return data
      ? { ok: true as const, data: null }
      : { ok: false as const, code: problemCode(error) };
  });
}
