import { cookies } from "next/headers";
import { defaultLocale, isLocale, type Locale } from "@nivasgo/i18n";

export const LOCALE_COOKIE = "nivasgo-locale";

/** The visitor's language from the cookie set by the EN / తెలుగు switch. */
export async function getLocale(): Promise<Locale> {
  const value = (await cookies()).get(LOCALE_COOKIE)?.value;
  return isLocale(value) ? value : defaultLocale;
}

/** A page opened from a message (`?lang=te` in the link): the message's language, unless the visitor already
 * chose one with the EN / తెలుగు switch (their choice wins, so the switch still works on that page). */
export async function getLocaleFor(lang: string | string[] | undefined): Promise<Locale> {
  const chosen = (await cookies()).get(LOCALE_COOKIE)?.value;
  if (isLocale(chosen)) return chosen;
  return typeof lang === "string" && isLocale(lang) ? lang : defaultLocale;
}
