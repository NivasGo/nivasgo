"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  problemCode,
  raiseComplaint,
  reopenComplaint,
  withSession,
  type ComplaintIn,
} from "@/lib/api-actions";

export type RaiseResult = { ok: true; id: string } | { ok: false; code: string };

const UUID = /^[0-9a-f-]{36}$/i;

/** A resident raises a complaint about their current place to live (docs/adr/0032 §4). */
export async function raiseComplaintAction(body: ComplaintIn): Promise<RaiseResult> {
  if (body.photo_upload_id && !UUID.test(body.photo_upload_id)) {
    return { ok: false, code: "validation_failed" };
  }
  return withSession(async (client) => {
    const { data, error } = await raiseComplaint({ client, body });
    if (!data) return { ok: false, code: problemCode(error) };
    revalidatePath("/complaints");
    return { ok: true, id: data.id };
  });
}

/** Not fixed after all: reopen within 7 days of it being resolved, saying what is still wrong. */
export async function reopenComplaintAction(id: string, f: FormData): Promise<void> {
  if (!UUID.test(id)) redirect("/complaints");
  const note = String(f.get("note") ?? "").trim();
  const r = await withSession(async (client) => {
    const { data, error } = await reopenComplaint({
      client,
      path: { complaint_id: id },
      body: { note },
    });
    return data ? { ok: true as const } : { ok: false as const, code: problemCode(error) };
  });
  revalidatePath(`/complaints/${id}`);
  redirect(r.ok ? `/complaints/${id}?reopened=1` : `/complaints/${id}?error=${r.code}`);
}
