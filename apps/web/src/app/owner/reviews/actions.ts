"use server";

import { flagReview, problemCode, replyToReview } from "@nivasgo/api-client";
import { WEB_SESSION, currentUser, sessionClient } from "@nivasgo/web-session";
import { revalidatePath } from "next/cache";

export type ReviewOp =
  { op: "reply"; id: string; text: string } | { op: "flag"; id: string; reason: string };

/** Owner reply or flag; the API checks the operator and role, and audits both. */
export async function reviewOpAction(
  a: ReviewOp,
): Promise<{ ok: true } | { ok: false; code: string }> {
  if (!/^[0-9a-f-]{36}$/i.test(a.id)) return { ok: false, code: "validation_failed" };
  if (!(await currentUser(WEB_SESSION))) return { ok: false, code: "unauthenticated" };
  const client = await sessionClient(WEB_SESSION);
  const { data, error } =
    a.op === "reply"
      ? await replyToReview({ client, path: { review_id: a.id }, body: { text: a.text.trim() } })
      : await flagReview({ client, path: { review_id: a.id }, body: { reason: a.reason.trim() } });
  if (!data) return { ok: false, code: problemCode(error) };
  revalidatePath("/owner/reviews");
  return { ok: true };
}
