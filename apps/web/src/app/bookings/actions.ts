"use server";

import {
  acceptVisitTime,
  cancelBooking,
  cancelVisit,
  problemCode,
  withSession,
} from "@/lib/api-actions";
import type { TenantCancelIn } from "@nivasgo/api-client";

export type ActionResult = { ok: true } | { ok: false; code: string };

const UUID = /^[0-9a-f-]{36}$/i;

export type CancelReasonCode = NonNullable<TenantCancelIn["reason_code"]>;
const CODES: readonly string[] = [
  "found_other",
  "plans_changed",
  "too_far",
] satisfies CancelReasonCode[];

/** Cancel with the reason the tenant chose: a ready reason (code) or their own words. Never a default. */
export async function cancelRequestAction(
  kind: "visit" | "booking",
  id: string,
  why: { reason_code: CancelReasonCode } | { reason: string },
): Promise<ActionResult> {
  const body =
    "reason_code" in why
      ? CODES.includes(why.reason_code)
        ? { reason_code: why.reason_code }
        : null
      : why.reason.trim().length >= 3
        ? { reason: why.reason.trim() }
        : null;
  if (!UUID.test(id) || !body) return { ok: false, code: "validation_failed" };
  return withSession(async (client) => {
    const { data, error } =
      kind === "visit"
        ? await cancelVisit({ client, path: { visit_id: id }, body })
        : await cancelBooking({ client, path: { booking_id: id }, body });
    return data ? { ok: true } : { ok: false, code: problemCode(error) };
  });
}

export async function acceptTimeAction(id: string): Promise<ActionResult> {
  if (!UUID.test(id)) return { ok: false, code: "validation_failed" };
  return withSession(async (client) => {
    const { data, error } = await acceptVisitTime({ client, path: { visit_id: id } });
    return data ? { ok: true } : { ok: false, code: problemCode(error) };
  });
}
