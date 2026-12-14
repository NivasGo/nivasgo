"use server";

import {
  bookingCandidateBeds,
  ownerAcceptBooking,
  ownerCancelBooking,
  ownerCompleteVisit,
  ownerConfirmVisit,
  ownerDeclineBooking,
  ownerDeclineVisit,
  ownerMarkBookingPaid,
  ownerProposeVisitTime,
  ownerVisitNoShow,
  ownerUndoAcceptBooking,
  problemCode,
  visitSlots,
  withSession,
  type CandidateBed,
} from "@/lib/api-actions";

export type OwnerActionResult = { ok: true } | { ok: false; code: string };
const UUID = /^[0-9a-f-]{36}$/i;

type Action =
  | { do: "confirm_visit"; id: string }
  | { do: "complete_visit"; id: string }
  | { do: "no_show_visit"; id: string }
  | { do: "propose_visit"; id: string; slotAt: string }
  | { do: "decline_visit"; id: string; reason: string }
  | { do: "accept_booking"; id: string; bedId?: string }
  | { do: "undo_accept"; id: string }
  | { do: "decline_booking"; id: string; reason: string }
  | { do: "mark_paid"; id: string; reference: string }
  | { do: "cancel_booking"; id: string; reason: string };

/** One entry point for the owner's replies; every call is checked and audited by the API. */
export async function ownerAction(a: Action): Promise<OwnerActionResult> {
  if (!UUID.test(a.id)) return { ok: false, code: "validation_failed" };
  return withSession(async (client) => {
    const visit = { visit_id: a.id };
    const booking = { booking_id: a.id };
    let r: { data?: unknown; error?: unknown };
    switch (a.do) {
      case "confirm_visit":
        r = await ownerConfirmVisit({ client, path: visit });
        break;
      case "complete_visit":
        r = await ownerCompleteVisit({ client, path: visit });
        break;
      case "no_show_visit":
        r = await ownerVisitNoShow({ client, path: visit });
        break;
      case "propose_visit":
        r = await ownerProposeVisitTime({ client, path: visit, body: { slot_at: a.slotAt } });
        break;
      case "decline_visit":
        r = await ownerDeclineVisit({ client, path: visit, body: { reason: a.reason.trim() } });
        break;
      case "accept_booking":
        r = await ownerAcceptBooking({ client, path: booking, body: { bed_id: a.bedId ?? null } });
        break;
      case "undo_accept":
        r = await ownerUndoAcceptBooking({ client, path: booking });
        break;
      case "decline_booking":
        r = await ownerDeclineBooking({ client, path: booking, body: { reason: a.reason.trim() } });
        break;
      case "mark_paid":
        r = await ownerMarkBookingPaid({
          client,
          path: booking,
          body: { reference: a.reference.trim() },
        });
        break;
      case "cancel_booking":
        r = await ownerCancelBooking({ client, path: booking, body: { reason: a.reason.trim() } });
        break;
    }
    return r.data ? { ok: true } : { ok: false, code: problemCode(r.error) };
  });
}

export async function loadBeds(bookingId: string): Promise<CandidateBed[]> {
  if (!UUID.test(bookingId)) return [];
  const r = await withSession(async (client) => {
    const { data } = await bookingCandidateBeds({ client, path: { booking_id: bookingId } });
    return { ok: true as const, beds: data ?? [] };
  });
  return r.ok ? r.beds : [];
}

export async function loadSlots(slug: string): Promise<string[]> {
  if (!/^[a-z0-9-]{3,120}$/.test(slug)) return [];
  const r = await withSession(async (client) => {
    const { data } = await visitSlots({ client, path: { slug } });
    return { ok: true as const, slots: data?.slots ?? [] };
  });
  return r.ok ? r.slots : [];
}
