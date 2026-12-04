"use server";

import { joinWaitlist, problemCode } from "@nivasgo/api-client";
import { withSession } from "@/lib/api-actions";

/** "Notify me" on a full room type (part A2). Logged-out visitors get { code: "unauthenticated" }. */
export async function notifyMe(room: {
  propertyId: string;
  sharing: number;
  ac: boolean;
  attachedBath: boolean;
}): Promise<{ ok: true } | { ok: false; code: string }> {
  return withSession(async (client) => {
    const { data, error } = await joinWaitlist({
      client,
      body: {
        property_id: room.propertyId,
        sharing: room.sharing,
        ac: room.ac,
        attached_bath: room.attachedBath,
      },
    });
    return data ? { ok: true as const } : { ok: false as const, code: problemCode(error) };
  });
}
