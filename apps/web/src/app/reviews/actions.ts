"use server";

import { revalidatePath } from "next/cache";
import {
  deleteMyReview,
  problemCode,
  withSession,
  writeReview,
  type ReviewIn,
} from "@/lib/api-actions";

export type ReviewResult = { ok: true } | { ok: false; code: string };

const UUID = /^[0-9a-f-]{36}$/i;

export async function writeReviewAction(body: ReviewIn): Promise<ReviewResult> {
  if (!UUID.test(body.stay_id)) return { ok: false, code: "validation_failed" };
  return withSession(async (client) => {
    const { data, error } = await writeReview({ client, body });
    if (!data) return { ok: false, code: problemCode(error) };
    revalidatePath("/reviews");
    return { ok: true };
  });
}

export async function withdrawReviewAction(id: string): Promise<ReviewResult> {
  if (!UUID.test(id)) return { ok: false, code: "validation_failed" };
  return withSession(async (client) => {
    const { error, response } = await deleteMyReview({ client, path: { review_id: id } });
    if (response?.status !== 204) return { ok: false, code: problemCode(error) };
    revalidatePath("/reviews");
    return { ok: true };
  });
}
