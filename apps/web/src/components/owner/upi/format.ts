import { formatDateTime, t, type Locale } from "@nivasgo/i18n";

/** "Wed, 2 Dec, 6:12 PM" in IST (formats from @nivasgo/i18n). */
export const whenText = formatDateTime;

/** "says paid Wed, 2 Dec, 6:12 PM", or a plain note while the payer has not said they paid. */
export function upiSaysPaid(locale: Locale, iso: string | null | undefined): string {
  return iso
    ? t(locale, "uo.says", { when: formatDateTime(locale, iso) })
    : t(locale, "uo.notPaidYet");
}
