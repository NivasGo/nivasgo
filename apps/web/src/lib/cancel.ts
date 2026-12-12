import { t, type Locale, type MessageKey } from "@nivasgo/i18n";

/** Why a visit or booking was cancelled, in the reader's language: the ready reason for its code, else as typed. */
export function cancelReasonText(
  locale: Locale,
  item: { cancel_reason: string | null; cancel_reason_code?: string | null },
): string {
  return item.cancel_reason_code
    ? t(locale, `cancel.${item.cancel_reason_code}` as MessageKey)
    : (item.cancel_reason ?? "");
}
