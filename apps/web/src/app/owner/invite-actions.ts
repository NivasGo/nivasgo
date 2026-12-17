"use server";

import {
  createResidentInvite,
  createTeamInvite,
  getResidentInvite,
  problemCode,
  problemCounts,
  revokeResidentInvite,
  unlinkResident,
  revokeTeamInvite,
  type ResidentInvite,
  type TeamInvite,
} from "@nivasgo/api-client";
import { WEB_SESSION, sessionClient } from "@nivasgo/web-session";
import { revalidatePath } from "next/cache";

/**
 * Invite links (docs/adr/0036 §7). The link comes back once, straight to the owner's browser for the QR, Copy and
 * the wa.me share; NivasGo keeps only its hash and never sends it anywhere.
 */
export type InviteResult<T> =
  { ok: true; data: T } | { ok: false; code: string; counts?: Record<string, number> };
export type MadeInvite = { url: string; expiresAt: string };

const fail = (error: unknown): { ok: false; code: string; counts?: Record<string, number> } => {
  const counts = problemCounts(error);
  return counts
    ? { ok: false, code: problemCode(error), counts }
    : { ok: false, code: problemCode(error) };
};

export async function residentInviteState(stayId: string): Promise<InviteResult<ResidentInvite>> {
  const client = await sessionClient(WEB_SESSION);
  const { data, error } = await getResidentInvite({ client, path: { stay_id: stayId } });
  return data ? { ok: true, data } : fail(error);
}

export async function makeResidentInvite(stayId: string): Promise<InviteResult<MadeInvite>> {
  const client = await sessionClient(WEB_SESSION);
  const { data, error } = await createResidentInvite({ client, path: { stay_id: stayId } });
  return data ? { ok: true, data: { url: data.url, expiresAt: data.expires_at } } : fail(error);
}

export async function stopResidentInvite(stayId: string): Promise<InviteResult<ResidentInvite>> {
  const client = await sessionClient(WEB_SESSION);
  const { data, error } = await revokeResidentInvite({ client, path: { stay_id: stayId } });
  return data ? { ok: true, data } : fail(error);
}

/** The wrong account accepted the invite: drop the link so a new invite can go out (ADR 0036 §8). */
export async function unlinkFromApp(stayId: string): Promise<InviteResult<ResidentInvite>> {
  const client = await sessionClient(WEB_SESSION);
  const { data, error } = await unlinkResident({ client, path: { stay_id: stayId } });
  return data ? { ok: true, data } : fail(error);
}

export async function makeTeamInvite(
  operatorId: string,
  body: { name: string; phone: string; role: "warden" | "staff" },
): Promise<InviteResult<MadeInvite & { invite: TeamInvite }>> {
  const client = await sessionClient(WEB_SESSION);
  const { data, error } = await createTeamInvite({
    client,
    body,
    headers: { "x-operator-id": operatorId },
  });
  if (!data) return fail(error);
  revalidatePath("/owner/staff");
  return { ok: true, data: { url: data.url, expiresAt: data.expires_at, invite: data.invite } };
}

export async function stopTeamInvite(
  operatorId: string,
  inviteId: string,
): Promise<InviteResult<TeamInvite>> {
  const client = await sessionClient(WEB_SESSION);
  const { data, error } = await revokeTeamInvite({
    client,
    path: { invite_id: inviteId },
    headers: { "x-operator-id": operatorId },
  });
  if (!data) return fail(error);
  revalidatePath("/owner/staff");
  return { ok: true, data };
}
