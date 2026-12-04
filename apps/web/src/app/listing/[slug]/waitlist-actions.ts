"use server";

import { joinWaitlist, problemCode } from "@nivasgo/api-client";
import { withSession } from "@/lib/api-actions";

/**
 * "Notify me" on a full room type (part A2), as the listing shows it: sharing, AC, bathroom and rent (another
 * room with the same sharing/AC/bath can have beds at a different rent). Logged-out visitors get
 * { code: "unauthenticated" }.
 */
export async function notifyMe(room: {
  propertyId: string;
  sharing: number;
  ac: boolean;
  attachedBath: boolean;
  rentPaise: number;
}): Promise<{ ok: true } | { ok: false; code: string }> {
  return withSession(async (client) => {
    const { data, error } = await joinWaitlist({
      client,
      body: {
        property_id: room.propertyId,
        sharing: room.sharing,
        ac: room.ac,
        attached_bath: room.attachedBath,
        rent_paise: room.rentPaise,
      },
    });
    return data ? { ok: true as const } : { ok: false as const, code: problemCode(error) };
  });
}
