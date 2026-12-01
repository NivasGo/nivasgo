"use server";

import {
  acceptVisitTime,
  cancelBooking,
  cancelVisit,
  problemCode,
  withSession,
} from "@/lib/api-actions";

export type ActionResult = { ok: true } | { ok: false; code: string };

const UUID = /^[0-9a-f-]{36}$/i;

export async function cancelRequestAction(
  kind: "visit" | "booking",
  id: string,
  reason: string,
): Promise<ActionResult> {
  if (!UUID.test(id) || reason.trim().length < 3) return { ok: false, code: "validation_failed" };
  const body = { reason: reason.trim() };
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
