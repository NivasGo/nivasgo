"use server";

import {
  addUpiId,
  confirmLateUpiBooking,
  confirmOnlineAccountChange,
  confirmOnlineAccountChangeByEmail,
  emailOnlineAccountChangeLink,
  endPropertyUpiId,
  markUpiNotReceived,
  markUpiReceived,
  problemCode,
  recordUpiRefund,
  setBookingHoldHours,
  setPaymentType,
  setRentDay,
  type NotReceivedIn,
  type UpiRefundIn,
} from "@nivasgo/api-client";
import { WEB_SESSION, currentUser, sessionClient } from "@nivasgo/web-session";
import { revalidatePath } from "next/cache";

/** The shape `useReauth` expects: ok, or a code (`reauth_required` opens "Confirm it's you" and retries). */
export type UpiResult<T = undefined> = { ok: true; data?: T } | { ok: false; code: string };

type NotReceivedCode = NonNullable<NotReceivedIn["reason_code"]>;
export type RefundCode = NonNullable<UpiRefundIn["reason_code"]>;

const op = (operatorId: string) => ({ "x-operator-id": operatorId });

async function call<T = undefined>(
  fn: (
    client: Awaited<ReturnType<typeof sessionClient>>,
  ) => Promise<{ data?: unknown; error?: unknown }>,
  pick?: (data: never) => T,
  refresh = true,
): Promise<UpiResult<T>> {
  if (!(await currentUser(WEB_SESSION))) return { ok: false, code: "unauthenticated" };
  const r = await fn(await sessionClient(WEB_SESSION));
  if (!r.data) return { ok: false, code: problemCode(r.error) };
  // Received / Not received keep the row with its message on screen; re-rendering the page now would drop the row
  // (and the message) at once. Today and the lists are fresh on the next visit.
  if (refresh) revalidatePath("/owner", "layout");
  return { ok: true, data: pick ? pick(r.data as never) : undefined };
}

/** Received: the money is in the owner's UPI app. Owners and wardens; the API audits it. */
export async function upiReceivedAction(
  paymentId: string,
  operatorId: string,
): Promise<UpiResult<{ ref: string; late: boolean }>> {
  return call(
    (client) =>
      markUpiReceived({ client, headers: op(operatorId), body: { payment_id: paymentId } }),
    (d: { ref: string; late: boolean }) => ({ ref: d.ref, late: d.late }),
    false,
  );
}

/** Not received, with the reason the payer will see. */
export async function upiNotReceivedAction(
  paymentId: string,
  why: { reason_code: NotReceivedCode } | { reason: string },
  operatorId: string,
): Promise<UpiResult> {
  // A ready reason as its code (the tenant reads it in their own language), else the owner's words as typed.
  const body =
    "reason_code" in why
      ? { payment_id: paymentId, reason_code: why.reason_code }
      : { payment_id: paymentId, reason: why.reason.trim() };
  return call(
    (client) => markUpiNotReceived({ client, headers: op(operatorId), body }),
    undefined,
    false,
  );
}

/** Accept again: a booking amount that arrived after the hold ended confirms the booking (bed still available). */
export async function upiConfirmLateAction(
  paymentId: string,
  operatorId: string,
): Promise<UpiResult<string>> {
  return call(
    (client) =>
      confirmLateUpiBooking({ client, headers: op(operatorId), body: { payment_id: paymentId } }),
    (d: { booking_ref: string }) => d.booking_ref,
  );
}

/** Record a refund the owner sent from their own UPI app (owners only). */
export async function upiRecordRefundAction(
  paymentId: string,
  why: { reason_code: RefundCode } | { reason: string },
  upiRef: string,
  operatorId: string,
): Promise<UpiResult<string>> {
  const upi_ref = upiRef.trim() || null;
  return call(
    (client) =>
      recordUpiRefund({
        client,
        headers: op(operatorId),
        body:
          "reason_code" in why
            ? { payment_id: paymentId, reason_code: why.reason_code, upi_ref }
            : { payment_id: paymentId, reason: why.reason.trim(), upi_ref },
      }),
    (d: { ref: string }) => d.ref,
  );
}

export async function paymentTypeAction(
  purpose: "booking_amount" | "rent" | "deposit",
  upiEnabled: boolean,
  onlineEnabled: boolean,
  operatorId: string,
): Promise<UpiResult> {
  return call((client) =>
    setPaymentType({
      client,
      headers: op(operatorId),
      body: { purpose, upi_enabled: upiEnabled, online_enabled: onlineEnabled },
    }),
  );
}

export async function holdHoursAction(hours: number, operatorId: string): Promise<UpiResult> {
  return call((client) =>
    setBookingHoldHours({ client, headers: op(operatorId), body: { hours } }),
  );
}

/** When rent falls due (docs/adr/0035): applies to residents who move in from now on. */
export async function rentDayAction(
  mode: "move_in_day" | "fixed",
  fixedDay: number | null,
  operatorId: string,
): Promise<UpiResult> {
  return call((client) =>
    setRentDay({ client, headers: op(operatorId), body: { mode, fixed_day: fixedDay } }),
  );
}

/** Needs a recent "Confirm it's you": 403 `reauth_required`, which the form's `useReauth` handles and retries. */
export async function addUpiIdAction(
  propertyId: string | null,
  upiId: string,
  upiName: string,
  operatorId: string,
): Promise<UpiResult> {
  return call((client) =>
    addUpiId({
      client,
      headers: op(operatorId),
      body: { property_id: propertyId, upi_id: upiId.trim(), upi_name: upiName.trim() },
    }),
  );
}

export async function endUpiOverrideAction(
  propertyId: string,
  operatorId: string,
): Promise<UpiResult> {
  return call((client) =>
    endPropertyUpiId({ client, headers: op(operatorId), body: { property_id: propertyId } }),
  );
}

/** Confirm NivasGo's change of the online payment account. Needs a code to the owner's mobile in the last
 * 10 minutes (403 `reauth_code_required`, which `useReauth` handles and retries). */
export async function confirmOnlineChangeAction(
  changeId: string,
  operatorId: string,
): Promise<UpiResult> {
  return call(
    (client) =>
      confirmOnlineAccountChange({
        client,
        headers: op(operatorId),
        path: { account_change_id: changeId },
      }),
    undefined,
    false, // keep "Confirmed" on screen; the page is fresh on the next visit
  );
}

/** "Email me a confirm link" (while SMS codes are off): the API sends it to the owner's own verified email. */
export async function emailOnlineChangeLinkAction(
  changeId: string,
  operatorId: string,
): Promise<UpiResult> {
  return call(
    (client) =>
      emailOnlineAccountChangeLink({
        client,
        headers: op(operatorId),
        path: { account_change_id: changeId },
      }),
    undefined,
    false,
  );
}

/** The emailed link's page: confirms with this session AND the link's token (both are needed). */
export async function confirmOnlineChangeByEmailAction(
  token: string,
  operatorId: string,
): Promise<UpiResult> {
  return call(
    (client) =>
      confirmOnlineAccountChangeByEmail({ client, headers: op(operatorId), body: { token } }),
    undefined,
    false,
  );
}
