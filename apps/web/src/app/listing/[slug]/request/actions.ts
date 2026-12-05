"use server";

import {
  problemCode,
  withSession,
  requestBooking,
  requestVisit,
  rescheduleVisit,
  updateMe,
} from "@/lib/api-actions";

/** `ref` (VS-/BK-) picks the request on /bookings?sent=1. */
export type RequestResult = { ok: true; ref: string } | { ok: false; code: string };

export async function sendVisitRequest(input: {
  propertyId: string;
  slotAt: string;
  mode: "in_person" | "video";
  note?: string;
  name?: string;
}): Promise<RequestResult> {
  return withSession(async (client) => {
    if (input.name) {
      const r = await updateMe({ client, body: { name: input.name } });
      if (!r.data) return { ok: false, code: problemCode(r.error) };
    }
    const { data, error } = await requestVisit({
      client,
      body: {
        property_id: input.propertyId,
        slot_at: input.slotAt,
        mode: input.mode,
        note: input.note?.trim() || null,
      },
    });
    return data ? { ok: true, ref: data.ref } : { ok: false, code: problemCode(error) };
  });
}

export async function sendRescheduleRequest(
  visitId: string,
  slotAt: string,
): Promise<RequestResult> {
  return withSession(async (client) => {
    const { data, error } = await rescheduleVisit({
      client,
      path: { visit_id: visitId },
      body: { slot_at: slotAt },
    });
    return data ? { ok: true, ref: data.ref } : { ok: false, code: problemCode(error) };
  });
}

export async function sendBookingRequest(input: {
  propertyId: string;
  sharing: number;
  ac: boolean;
  attachedBath: boolean;
  /** The rent shown for the chosen room type (rooms of one type can differ in rent). */
  rentPaise: number;
  moveInDate: string;
  stayMonths: 1 | 3 | 6 | 12;
  note?: string;
  occupation?: string;
  employer?: string;
  consent: boolean;
  name?: string;
}): Promise<RequestResult> {
  return withSession(async (client) => {
    if (input.name) {
      const r = await updateMe({ client, body: { name: input.name } });
      if (!r.data) return { ok: false, code: problemCode(r.error) };
    }
    const { data, error } = await requestBooking({
      client,
      body: {
        property_id: input.propertyId,
        sharing: input.sharing,
        ac: input.ac,
        attached_bath: input.attachedBath,
        rent_paise: input.rentPaise,
        move_in_date: input.moveInDate,
        stay_months: input.stayMonths,
        note: input.note?.trim() || null,
        occupation: input.occupation?.trim() || null,
        employer_or_institute: input.employer?.trim() || null,
        share_consent: input.consent,
      },
    });
    return data ? { ok: true, ref: data.ref } : { ok: false, code: problemCode(error) };
  });
}
