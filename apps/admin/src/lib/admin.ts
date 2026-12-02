import type { Me } from "@nivasgo/api-client";
import type { Locale, MessageKey } from "@nivasgo/i18n";
import { ADMIN_SESSION, hasRole, sessionClient } from "@nivasgo/web-session";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/guard";
import { getLocale } from "@/lib/locale";

export type PlatformRole = "platform_admin" | "support" | "finance" | "moderator";

const ALL: PlatformRole[] = ["platform_admin", "support", "finance", "moderator"];
const ADMIN: PlatformRole[] = ["platform_admin"];
const SUPPORT: PlatformRole[] = ["platform_admin", "support"];
const FINANCE: PlatformRole[] = ["platform_admin", "finance"];
const MODERATION: PlatformRole[] = ["platform_admin", "moderator"];

/** Console sections and who may open them (the API enforces the same roles). */
export const SECTIONS: { href: string; label: MessageKey; roles: PlatformRole[] }[] = [
  { href: "/dashboard", label: "admin.nav.overview", roles: ALL },
  { href: "/verification", label: "admin.nav.verification", roles: ADMIN },
  { href: "/photos", label: "admin.nav.photos", roles: MODERATION },
  { href: "/listings", label: "admin.nav.listings", roles: MODERATION },
  { href: "/reviews", label: "admin.nav.reviews", roles: MODERATION },
  { href: "/bookings", label: "admin.nav.bookings", roles: [...SUPPORT, "finance"] },
  { href: "/finance", label: "admin.nav.finance", roles: FINANCE },
  { href: "/templates", label: "admin.nav.templates", roles: SUPPORT },
  { href: "/integrations", label: "admin.nav.integrations", roles: ADMIN },
  { href: "/users", label: "admin.nav.users", roles: SUPPORT },
  { href: "/audit", label: "admin.nav.audit", roles: ADMIN },
  { href: "/flags", label: "admin.nav.flags", roles: ALL },
];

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
  if (!canOpen(user, href)) redirect("/dashboard");
  return { user, locale: await getLocale(), client: await sessionClient(ADMIN_SESSION) };
}

/** A safe "?error=" value from a failed action (an API error code). */
export function errorCode(value: string | string[] | undefined): string | null {
  const v = Array.isArray(value) ? value[0] : value;
  return v && /^[a-z_]{2,40}$/.test(v) ? v : null;
}
