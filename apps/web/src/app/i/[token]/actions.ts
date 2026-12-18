"use server";

import { acceptInvite, problemCode, type InviteAccepted } from "@nivasgo/api-client";
import type { Locale } from "@nivasgo/i18n";
import { WEB_SESSION, currentUser, sessionClient } from "@nivasgo/web-session";

/**
 * Accept an invite link with the signed-in account (docs/adr/0036 §7). The token never leaves the server call.
 * `agree`: the resident ticked "I agree" to the privacy notice (needed while their consent is pending).
 */
export async function acceptInviteAction(
  token: string,
  agree: boolean,
  language: Locale,
): Promise<{ ok: true; data: InviteAccepted } | { ok: false; code: string }> {
  if (!/^[A-Za-z0-9_-]{32,64}$/.test(token)) return { ok: false, code: "invite_not_found" };
  if (!(await currentUser(WEB_SESSION))) return { ok: false, code: "unauthenticated" };
  const client = await sessionClient(WEB_SESSION);
  const { data, error } = await acceptInvite({
    client,
    path: { token },
    body: { agree_to_privacy_notice: agree, language },
  });
  return data ? { ok: true, data } : { ok: false, code: problemCode(error) };
}
