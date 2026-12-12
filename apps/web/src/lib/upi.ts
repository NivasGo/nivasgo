import type { AppRoutersUpiPaymentsMethodOut } from "@nivasgo/api-client";
import { formatDate, formatTime, t, type Locale, type MessageKey } from "@nivasgo/i18n";

/** "Wed, 2 Dec, 6:12 PM" */
export const whenText = (locale: Locale, iso: string): string =>
  `${formatDate(locale, new Date(iso))}, ${formatTime(new Date(iso))}`;

/** The owner as a person says it: the UPI name's first word, "RAMESH KUMAR" -> "Ramesh". */
export function ownerFirstName(upiName: string): string {
  const first = upiName.trim().split(/\s+/)[0] ?? upiName;
  return first.charAt(0).toUpperCase() + first.slice(1).toLowerCase();
}

/** Why a way to pay isn't offered, in words for the tenant ("" when it is offered). */
export const reasonText = (
  locale: Locale,
  reason: AppRoutersUpiPaymentsMethodOut["reason"] | undefined,
): string => (reason ? t(locale, `upay.reason.${reason}` as MessageKey) : "");
