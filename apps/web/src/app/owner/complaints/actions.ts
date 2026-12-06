"use server";

import {
  assignComplaint,
  problemCode,
  recordRepairCost,
  updateComplaint,
} from "@nivasgo/api-client";
import { WEB_SESSION, currentUser, sessionClient } from "@nivasgo/web-session";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { rupeesToPaise } from "@/lib/book";

/**
 * Complaint actions (docs/adr/0032 §4). The API checks complaints.manage (staff only on the complaints
 * assigned to them; assigning and closing are for owners and wardens) and book.write for a repair cost.
 */
const UUID = /^[0-9a-f-]{36}$/i;
const STATUSES = ["in_progress", "resolved", "closed"] as const;
const METHODS = ["cash", "upi", "bank", "card"] as const;

const str = (f: FormData, name: string) => String(f.get(name) ?? "").trim();
const opt = (f: FormData, name: string) => str(f, name) || null;

async function client(id: string) {
  if (!(await currentUser(WEB_SESSION))) redirect(`/owner/login?next=/owner/complaints/${id}`);
  return sessionClient(WEB_SESSION);
}

function back(id: string, result: { error?: unknown }, saved: string): never {
  revalidatePath("/owner/complaints", "layout");
  revalidatePath("/owner");
  redirect(
    result.error
      ? `/owner/complaints/${id}?error=${problemCode(result.error)}`
      : `/owner/complaints/${id}?saved=${saved}`,
  );
}

export async function assignComplaintAction(id: string, f: FormData): Promise<void> {
  const assignee = str(f, "assignee_id");
  if (!UUID.test(id) || !UUID.test(assignee))
    redirect(`/owner/complaints/${id}?error=validation_failed`);
  const r = await assignComplaint({
    client: await client(id),
    path: { complaint_id: id },
    body: { assignee_id: assignee, note: opt(f, "note") },
  });
  back(id, r, "updated");
}

export async function updateComplaintAction(id: string, f: FormData): Promise<void> {
  const status = STATUSES.find((s) => s === str(f, "status"));
  if (!UUID.test(id) || !status) redirect(`/owner/complaints/${id}?error=validation_failed`);
  const r = await updateComplaint({
    client: await client(id),
    path: { complaint_id: id },
    body: { status, note: opt(f, "note") },
  });
  back(id, r, "updated");
}

export async function repairCostAction(id: string, f: FormData): Promise<void> {
  const amount = rupeesToPaise(str(f, "amount"));
  const method = METHODS.find((m) => m === str(f, "method")) ?? "cash";
  if (!UUID.test(id) || !amount || amount <= 0) {
    redirect(`/owner/complaints/${id}?error=validation_failed#repair-cost`);
  }
  const r = await recordRepairCost({
    client: await client(id),
    path: { complaint_id: id },
    body: { amount_paise: amount, method, vendor: opt(f, "vendor") },
  });
  revalidatePath("/owner/book", "layout");
  back(id, r, "cost");
}
