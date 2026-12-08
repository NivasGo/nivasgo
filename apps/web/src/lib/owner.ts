import "server-only";
import { listProperties, type Me, type PropertySummary } from "@nivasgo/api-client";
import { WEB_SESSION, currentUser, hasRole, sessionClient } from "@nivasgo/web-session";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

export const OWNER_PROPERTY_COOKIE = "nivasgo-owner-p";

export type OwnerContext = {
  user: Me;
  properties: PropertySummary[];
  property: PropertySummary | null;
  isOwner: boolean;
  canManage: boolean; // owner or warden (staff: bed map only)
};

/** A link from an owner's message: /r/<code> (SMS, push) or the console request (email, WhatsApp buttons). */
export function isRequestLink(next: string): boolean {
  return next.startsWith("/r/") || next.startsWith("/owner/requests?booking=");
}

/** The signed-in operator user, their PGs and the PG being worked on (cookie, else the first). */
export async function ownerContext(next: string): Promise<OwnerContext> {
  const user = await currentUser(WEB_SESSION);
  if (!user) redirect(`/owner/login?next=${encodeURIComponent(next)}`);
  if (!hasRole(user, "owner", "warden", "staff")) {
    // Signed in as someone else (e.g. a tenant) on a request link from an owner's message: owner login, keeping the
    // link, so the owner lands back on that request after logging in. Other console pages: List your property.
    if (isRequestLink(next)) redirect(`/owner/login?next=${encodeURIComponent(next)}&as=owner`);
    redirect("/list-your-pg");
  }
  // Added an authenticator app (Account): owner screens need its code in this session first.
  if (user.mfa.required && !user.mfa.satisfied) {
    redirect(`/owner/verify?next=${encodeURIComponent(next)}`);
  }
  const { data } = await listProperties({ client: await sessionClient(WEB_SESSION) });
  const properties = data ?? [];
  const wanted = (await cookies()).get(OWNER_PROPERTY_COOKIE)?.value;
  const property = properties.find((p) => p.id === wanted) ?? properties[0] ?? null;
  return {
    user,
    properties,
    property,
    isOwner: hasRole(user, "owner"),
    canManage: hasRole(user, "owner", "warden"),
  };
}
