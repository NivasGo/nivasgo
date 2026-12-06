import type { Me } from "@nivasgo/api-client";
import type { Locale, MessageKey } from "@nivasgo/i18n";
import { ADMIN_SESSION, hasRole, sessionClient } from "@nivasgo/web-session";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/guard";
import { getLocale } from "@/lib/locale";

export type PlatformRole = "platform_admin" | "support" | "finance" | "moderator";
export type ConsoleRole = PlatformRole | "authority_user";

const ALL: PlatformRole[] = ["platform_admin", "support", "finance", "moderator"];
const ADMIN: PlatformRole[] = ["platform_admin"];
const SUPPORT: PlatformRole[] = ["platform_admin", "support"];
const FINANCE: PlatformRole[] = ["platform_admin", "finance"];
const MODERATION: PlatformRole[] = ["platform_admin", "moderator"];
const OFFICER: ConsoleRole[] = ["authority_user"];

/** Console sections and who may open them (the API enforces the same roles). */
export const SECTIONS: { href: string; label: MessageKey; roles: ConsoleRole[] }[] = [
  { href: "/dashboard", label: "admin.nav.overview", roles: ALL },
  { href: "/verification", label: "admin.nav.verification", roles: ADMIN },
  { href: "/photos", label: "admin.nav.photos", roles: MODERATION },
  { href: "/listings", label: "admin.nav.listings", roles: MODERATION },
  { href: "/reviews", label: "admin.nav.reviews", roles: MODERATION },
  { href: "/bookings", label: "admin.nav.bookings", roles: [...SUPPORT, "finance"] },
  { href: "/finance", label: "admin.nav.finance", roles: FINANCE },
  // Owner pricing (docs/adr/0031): finance views; only platform admins change anything (the API checks).
  { href: "/pricing", label: "admin.nav.pricing", roles: FINANCE },
  { href: "/templates", label: "admin.nav.messages", roles: SUPPORT },
  { href: "/integrations", label: "admin.nav.integrations", roles: ADMIN },
  { href: "/sms-usage", label: "admin.nav.smsUsage", roles: ALL },
  { href: "/support", label: "admin.nav.support", roles: SUPPORT },
  { href: "/users", label: "admin.nav.users", roles: SUPPORT },
  { href: "/audit", label: "admin.nav.audit", roles: ADMIN },
  { href: "/flags", label: "admin.nav.flags", roles: ALL },
  { href: "/authority-requests", label: "admin.nav.authorityQueue", roles: ADMIN },
  { href: "/authority-orgs", label: "admin.nav.authorityOrgs", roles: ADMIN },
  // Police and officials (docs/adr/0023): their own portal, nothing else.
  { href: "/authority", label: "admin.nav.authorityPortal", roles: OFFICER },
  { href: "/authority/requests", label: "admin.nav.authorityRequests", roles: OFFICER },
];

/** Police and officials with no platform role: the console shows them the authority portal only. */
export function isOfficerOnly(user: Me): boolean {
  return hasRole(user, "authority_user") && !hasRole(user, ...ALL);
}

/** Where a person lands after login, and when a section is not theirs. */
export function homeFor(user: Me): string {
  return isOfficerOnly(user) ? "/authority" : "/dashboard";
}

export function canOpen(user: Me, href: string): boolean {
  const section = SECTIONS.find((s) => s.href === href);
  return !!section && hasRole(user, ...section.roles);
}

/** Every console page: TOTP-verified session, a role for this section, the locale and an API client. */
export async function adminPage(href: string): Promise<{
  user: Me;
  locale: Locale;
  client: Awaited<ReturnType<typeof sessionClient>>;
}> {
  const user = await requireAdmin("ready");
  if (!canOpen(user, href)) redirect(homeFor(user));
  return { user, locale: await getLocale(), client: await sessionClient(ADMIN_SESSION) };
}

/** A safe "?error=" value from a failed action (an API error code). */
export function errorCode(value: string | string[] | undefined): string | null {
  const v = Array.isArray(value) ? value[0] : value;
  return v && /^[a-z_]{2,40}$/.test(v) ? v : null;
}
