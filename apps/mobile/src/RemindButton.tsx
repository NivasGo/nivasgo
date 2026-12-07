import { prepareRentReminder } from "@nivasgo/api-client";
import { errorMessage, rentReminderText, whatsAppUrl } from "@nivasgo/i18n";
import { useState } from "react";
import { Linking, type StyleProp, type ViewStyle } from "react-native";
import { useLocale } from "@/locale";
import { useSession } from "@/session";
import { Button } from "@/ui";

/**
 * "Remind" for a resident with Pending rent (Srini, owner walk fixes 2026-12-07): opens the owner's own WhatsApp
 * (wa.me) with a pre-written reminder in the resident's language (chosen at move-in): first name, amount, the
 * month and, when online payment is on, their pay link. Nothing goes through NivasGo's messaging and the text is
 * never logged. Owners and wardens only (the API needs ledger.write and residents.read). A failure goes to
 * `onError` so the screen shows it in its own message line.
 */
export function RemindButton({
  stayId,
  name,
  style,
  onError,
}: {
  stayId: string;
  /** For screen readers: "Remind · Mahesh". */
  name: string;
  style?: StyleProp<ViewStyle>;
  onError: (message: string) => void;
}) {
  const { locale, tr } = useLocale();
  const { withAuth } = useSession();
  const [busy, setBusy] = useState(false);
  return (
    <Button
      testID="remind"
      label={tr("oc.res.remind")}
      accessibilityLabel={`${tr("oc.res.remind")} · ${name}`}
      kind="secondary"
      disabled={busy}
      style={style}
      onPress={() => {
        setBusy(true);
        void withAuth((client) => prepareRentReminder({ client, path: { stay_id: stayId } })).then(
          (r) => {
            setBusy(false);
            const d = r?.data;
            if (!d) {
              const code = (r?.error as { code?: string } | undefined)?.code ?? "network_error";
              onError(errorMessage(locale, code));
              return;
            }
            const text = rentReminderText(d.language, {
              name: d.first_name,
              property: d.property_name,
              amountPaise: d.amount_paise,
              period: d.month,
              payUrl: d.pay_url,
            });
            Linking.openURL(whatsAppUrl(d.phone, text)).catch(() =>
              onError(errorMessage(locale, "network_error")),
            );
          },
        );
      }}
    />
  );
}
