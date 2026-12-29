import { reportProblem } from "@nivasgo/api-client";
import { errorMessage } from "@nivasgo/i18n";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { useLocale } from "@/locale";
import { Field, Note, Screen, useScreenStyles } from "@/screen";
import { useSession } from "@/session";
import { Button, Chip, Txt } from "@/ui";

const KINDS = ["booking_amount", "refund", "listing_mismatch", "conduct", "other"] as const;

/** Report a problem with a booking to NivasGo support (the answer comes back in the app and by SMS). */
export default function Report() {
  const { bookingId } = useLocalSearchParams<{ bookingId: string }>();
  const { locale, tr } = useLocale();
  const s = useScreenStyles();
  const { withAuth } = useSession();
  const [kind, setKind] = useState<(typeof KINDS)[number]>("other");
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const send = async () => {
    if (text.trim().length < 20) return setError(tr("dispute.help"));
    const r = await withAuth((client) =>
      reportProblem({
        client,
        path: { booking_id: bookingId },
        body: { kind, description: text.trim() },
      }),
    );
    if (r?.data) setDone(true);
    else
      setError(
        errorMessage(locale, (r?.error as { code?: string } | undefined)?.code ?? "network_error"),
      );
  };

  return (
    <Screen title={tr("dispute.report")}>
      {done ? (
        <>
          <Note>{tr("dispute.waiting")}</Note>
          <Button
            label={tr("nav.bookings")}
            onPress={() => router.navigate("/bookings")}
            kind="secondary"
          />
        </>
      ) : (
        <>
          <Txt size="small" weight="medium" tone="secondary">
            {tr("dispute.kind")}
          </Txt>
          <View style={s.rowWrap}>
            {KINDS.map((k) => (
              <Chip
                key={k}
                label={tr(`dispute.kind.${k}`)}
                selected={kind === k}
                onPress={() => setKind(k)}
              />
            ))}
          </View>
          <Field
            label={tr("dispute.what")}
            value={text}
            onChange={setText}
            multiline
            maxLength={2000}
            help={tr("dispute.help")}
          />
          {error && <Note tone="danger">{error}</Note>}
          <Button label={tr("dispute.send")} onPress={() => void send()} />
        </>
      )}
    </Screen>
  );
}
