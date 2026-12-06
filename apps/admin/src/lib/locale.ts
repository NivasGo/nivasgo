import { cookies } from "next/headers";
import { defaultLocale, isLocale, type Locale } from "@nivasgo/i18n";

/**
 * The admin console's own language cookie (2026-12-05). It used to share "nivasgo-locale" with the public
 * site, and cookies ignore ports: picking Telugu on the site (localhost:3200) opened the console
 * (localhost:3201) in Telugu. The console is English unless Telugu was picked in the console itself.
 */
export const LOCALE_COOKIE = "nivasgo-admin-locale";

/** The language from the console's EN / తెలుగు switch; English otherwise. */
export async function getLocale(): Promise<Locale> {
  const value = (await cookies()).get(LOCALE_COOKIE)?.value;
  return isLocale(value) ? value : defaultLocale;
}
