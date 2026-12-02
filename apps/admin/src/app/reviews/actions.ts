"use server";

import { moderateReview } from "@nivasgo/api-client";
import { ADMIN_SESSION, sessionClient } from "@nivasgo/web-session";
import { revalidatePath } from "next/cache";

/** Moderator decision on a review. Reject and remove need a reason (shown to the author). */
export async function decideReviewAction(
  reviewId: string,
  decision: "publish" | "reject" | "remove" | "keep",
  formData: FormData,
): Promise<void> {
  const reason = String(formData.get("reason") ?? "").trim();
  if ((decision === "reject" || decision === "remove") && reason.length < 5) return;
  await moderateReview({
    client: await sessionClient(ADMIN_SESSION),
    path: { review_id: reviewId },
    body: { decision, reason: reason || null },
  });
  revalidatePath("/reviews");
}
