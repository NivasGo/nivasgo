"use server";

import { recordHelpFeedback } from "@nivasgo/api-client";
import { liveClient } from "@/lib/api";
import { ARTICLES } from "@/lib/help";

/** "Was this helpful?": the article, the answer and the language only (no personal data). */
export async function sendHelpFeedback(
  slug: string,
  helpful: boolean,
  language: "en" | "te" | "hi",
): Promise<{ ok: boolean }> {
  if (!ARTICLES.includes(slug)) return { ok: false };
  try {
    const r = await recordHelpFeedback({
      client: await liveClient(),
      body: { slug, helpful, language },
    });
    return { ok: !r.error };
  } catch {
    return { ok: false };
  }
}
