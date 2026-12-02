"use server";

import {
  approveAuthorityRequest,
  createAuthorityOrg,
  createAuthorityRequest,
  createRoleGrant,
  problemCode,
  rejectAuthorityRequest,
  revokeAuthorityRequest,
  revokeRoleGrant,
  setAuthorityLocalities,
} from "@nivasgo/api-client";
import { ADMIN_SESSION, sessionClient } from "@nivasgo/web-session";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

/**
 * Authority access (docs/adr/0023). Officers create requests; platform admins approve, reject or revoke
 * them and manage organisations. The API checks roles, TOTP, the jurisdiction and the two-person rule, and
 * writes the audit rows; a failure comes back as `?error=<code>`.
 */
const client = () => sessionClient(ADMIN_SESSION);
const text = (f: FormData, name: string) => String(f.get(name) ?? "").trim();

async function run(path: string, call: () => Promise<{ error?: unknown }>): Promise<void> {
  const { error } = await call();
  if (error) redirect(`${path}${path.includes("?") ? "&" : "?"}error=${problemCode(error)}`);
  revalidatePath(path.split("?")[0] ?? path);
}

/** "Request resident details": one hostel register or one named person, with a legal reference. */
export async function createAuthorityRequestAction(f: FormData): Promise<void> {
  const scope = text(f, "scope") === "person" ? "person" : "register";
  const phoneDigits = text(f, "person_phone")
    .replace(/\D/g, "")
    .replace(/^91(?=\d{10}$)/, "");
  const confidential = f.get("confidential") === "on";
  const { data, error } = await createAuthorityRequest({
    client: await client(),
    body: {
      scope,
      property_id: text(f, "property_id") || null,
      person_name: scope === "person" ? text(f, "person_name") || null : null,
      person_phone: scope === "person" && phoneDigits ? `+91${phoneDigits}` : null,
      purpose: (["missing_person", "investigation", "safety_inspection"] as const).find(
        (p) => p === text(f, "purpose"),
      )!,
      legal_reference: text(f, "legal_reference"),
      access_hours: text(f, "access_hours") === "24" ? 24 : 72,
      confidential,
      confidential_reason: confidential ? text(f, "confidential_reason") || null : null,
      follows_request_id: text(f, "follows_request_id") || null,
    },
  });
  const follows = text(f, "follows_request_id");
  if (error)
    redirect(
      `/authority/requests?${follows ? `follows=${follows}&` : ""}error=${problemCode(error)}`,
    );
  revalidatePath("/authority/requests");
  redirect(`/authority/requests/${data!.id}`);
}

export async function approveAuthorityRequestAction(id: string, f: FormData): Promise<void> {
  await run("/authority-requests", async () =>
    approveAuthorityRequest({
      client: await client(),
      path: { request_id: id },
      body: { note: text(f, "note") || null },
    }),
  );
}

export async function rejectAuthorityRequestAction(id: string, f: FormData): Promise<void> {
  await run("/authority-requests", async () =>
    rejectAuthorityRequest({
      client: await client(),
      path: { request_id: id },
      body: { reason: text(f, "reason") },
    }),
  );
}

export async function revokeAuthorityRequestAction(id: string, f: FormData): Promise<void> {
  await run("/authority-requests?state=open", async () =>
    revokeAuthorityRequest({
      client: await client(),
      path: { request_id: id },
      body: { reason: text(f, "reason") },
    }),
  );
}

export async function createAuthorityOrgAction(city: string, f: FormData): Promise<void> {
  const kind = (["police", "municipal", "other"] as const).find((k) => k === text(f, "kind"));
  await run(`/authority-orgs?city=${city}`, async () =>
    createAuthorityOrg({
      client: await client(),
      body: {
        name: text(f, "name"),
        kind: kind ?? "police",
        jurisdiction: text(f, "jurisdiction"),
        city_slug: city,
        locality_ids: f.getAll("locality_ids").map(String),
      },
    }),
  );
}

export async function setAuthorityLocalitiesAction(orgId: string, f: FormData): Promise<void> {
  await run("/authority-orgs", async () =>
    setAuthorityLocalities({
      client: await client(),
      path: { org_id: orgId },
      body: { locality_ids: f.getAll("locality_ids").map(String) },
    }),
  );
}

/**
 * Gives an officer the authority_user role for this organisation. The officer already has an account with a
 * verified government email; the note says how we verified them. The other admins are emailed (API).
 */
export async function addOfficerAction(orgId: string, f: FormData): Promise<void> {
  const digits = text(f, "phone")
    .replace(/\D/g, "")
    .replace(/^91(?=\d{10}$)/, "");
  await run("/authority-orgs", async () =>
    createRoleGrant({
      client: await client(),
      body: {
        phone: `+91${digits}`,
        role: "authority_user",
        authority_org_id: orgId,
        verification_note: text(f, "verification_note") || null,
      },
    }),
  );
}

export async function removeOfficerAction(grantId: string, f: FormData): Promise<void> {
  await run("/authority-orgs", async () =>
    revokeRoleGrant({
      client: await client(),
      path: { grant_id: grantId },
      body: { reason: text(f, "reason") },
    }),
  );
}
