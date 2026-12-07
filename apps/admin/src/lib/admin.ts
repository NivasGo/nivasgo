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

/** Menu groups (Srini, 2026-12-07): the sidebar from 768px and the phone menu show sections under these. */
export type SectionGroup = "home" | "trust" | "bookings" | "support" | "system" | "authority";
export const GROUPS: { id: SectionGroup; label: MessageKey | null }[] = [
  { id: "home", label: null },
  { id: "trust", label: "admin.group.trust" },
  { id: "bookings", label: "admin.group.bookings" },
  { id: "support", label: "admin.group.support" },
  { id: "system", label: "admin.group.system" },
  { id: "authority", label: "admin.group.authority" },
];

/** Console sections, their menu group and who may open them (the API enforces the same roles). */
export const SECTIONS: {
  href: string;
  label: MessageKey;
  group: SectionGroup;
  roles: ConsoleRole[];
}[] = [
  { href: "/dashboard", label: "admin.nav.overview", group: "home", roles: ALL },
  { href: "/verification", label: "admin.nav.verification", group: "trust", roles: ADMIN },
  { href: "/photos", label: "admin.nav.photos", group: "trust", roles: MODERATION },
  { href: "/listings", label: "admin.nav.listings", group: "trust", roles: MODERATION },
  { href: "/reviews", label: "admin.nav.reviews", group: "trust", roles: MODERATION },
  {
    href: "/bookings",
    label: "admin.nav.bookings",
    group: "bookings",
    roles: [...SUPPORT, "finance"],
  },
  { href: "/finance", label: "admin.nav.finance", group: "bookings", roles: FINANCE },
  // Owner pricing (docs/adr/0031): finance views; only platform admins change anything (the API checks).
  { href: "/pricing", label: "admin.nav.pricing", group: "bookings", roles: FINANCE },
  { href: "/templates", label: "admin.nav.messages", group: "support", roles: SUPPORT },
  { href: "/sms-usage", label: "admin.nav.smsUsage", group: "support", roles: ALL },
  { href: "/support", label: "admin.nav.support", group: "support", roles: SUPPORT },
  { href: "/users", label: "admin.nav.users", group: "support", roles: SUPPORT },
  { href: "/integrations", label: "admin.nav.integrations", group: "system", roles: ADMIN },
  { href: "/flags", label: "admin.nav.flags", group: "system", roles: ALL },
  { href: "/audit", label: "admin.nav.audit", group: "system", roles: ADMIN },
  {
    href: "/authority-requests",
    label: "admin.nav.authorityQueue",
    group: "authority",
    roles: ADMIN,
  },
  { href: "/authority-orgs", label: "admin.nav.authorityOrgs", group: "authority", roles: ADMIN },
  // Police and officials (docs/adr/0023): their own portal, nothing else.
  { href: "/authority", label: "admin.nav.authorityPortal", group: "authority", roles: OFFICER },
  {
    href: "/authority/requests",
    label: "admin.nav.authorityRequests",
    group: "authority",
    roles: OFFICER,
  },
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
