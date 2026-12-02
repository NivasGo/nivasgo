"use server";

import {
  addToShortlist,
  mergeShortlist,
  problemCode,
  removeFromShortlist,
} from "@nivasgo/api-client";
import { WEB_SESSION, currentUser, sessionClient } from "@nivasgo/web-session";
import { revalidatePath } from "next/cache";

export type ShortlistResult = { ok: true; saved: boolean } | { ok: false; code: string };

/** Adds or removes a listing for the signed-in person. "unauthenticated" asks the UI to log in. */
export async function setShortlisted(propertyId: string, saved: boolean): Promise<ShortlistResult> {
  if (!/^[0-9a-f-]{36}$/i.test(propertyId)) return { ok: false, code: "validation_failed" };
  if (!(await currentUser(WEB_SESSION))) return { ok: false, code: "unauthenticated" };
  const client = await sessionClient(WEB_SESSION);
  const call = saved ? addToShortlist : removeFromShortlist;
  const { data, error } = await call({ client, path: { property_id: propertyId } });
  if (!data) return { ok: false, code: problemCode(error) };
  revalidatePath("/shortlist");
  return { ok: true, saved: data.shortlisted };
}

/** After login: listings saved on the device join the account's shortlist. */
export async function mergeShortlistAction(ids: string[]): Promise<boolean> {
  const valid = ids.filter((id) => /^[0-9a-f-]{36}$/i.test(id)).slice(0, 100);
  if (!valid.length || !(await currentUser(WEB_SESSION))) return false;
  const { data } = await mergeShortlist({
    client: await sessionClient(WEB_SESSION),
    body: { property_ids: valid },
  });
  if (!data) return false;
  revalidatePath("/shortlist");
  return true;
}
