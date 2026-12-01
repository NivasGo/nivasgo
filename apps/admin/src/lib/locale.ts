import { cookies } from "next/headers";
import { defaultLocale, isLocale, type Locale } from "@nivasgo/i18n";

export const LOCALE_COOKIE = "nivasgo-locale";

/** The visitor's language from the cookie set by the EN / తెలుగు switch. */
export async function getLocale(): Promise<Locale> {
  const value = (await cookies()).get(LOCALE_COOKIE)?.value;
  return isLocale(value) ? value : defaultLocale;
}
