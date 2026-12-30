import { errorMessage, formatDate, formatTime } from "@nivasgo/i18n";
import { View } from "react-native";
import { useLocale } from "@/locale";
import { useOffline } from "@/offline";
import { Note, Screen, useScreenStyles } from "@/screen";
import { Button, StateView, Txt } from "@/ui";

/**
 * Actions saved on this phone while offline: waiting ones go out by themselves when the network is back
 * (or with "Send now"); ones the API refused stay here with the reason until dismissed.
 */
export default function Queue() {
  const s = useScreenStyles();
  const { locale, tr } = useLocale();
  const { items, online, sending, sendNow, dismiss } = useOffline();
  const when = (iso: string) =>
    `${formatDate(locale, new Date(iso))}, ${formatTime(new Date(iso))}`;
  return (
    <Screen title={tr("app.queue.title")}>
      <Note tone={online ? "info" : "warn"}>
        {online ? tr("app.queue.help") : tr("app.offline")}
      </Note>
      {items.length === 0 && <StateView state="empty" message={tr("app.queue.empty")} />}
      {items.some((x) => x.state === "waiting") && (
        <Button
          label={tr("app.queue.sendNow")}
          onPress={() => void sendNow()}
          disabled={sending || !online}
        />
      )}
      {items.map((x) => (
        <View key={x.key} style={s.panel}>
          <Txt weight="semibold">{x.label}</Txt>
          <Txt size="small" tone="muted">
            {tr("app.queue.savedAt", { when: when(x.queuedAt) })}
          </Txt>
          {x.state === "failed" ? (
            <>
              <Txt size="small" tone="danger" accessibilityRole="alert">
                {tr("app.queue.notSent", { reason: errorMessage(locale, x.code ?? "generic") })}
              </Txt>
              <Button
                label={tr("app.queue.dismiss")}
                onPress={() => dismiss(x.key)}
                kind="secondary"
              />
            </>
          ) : (
            <Txt size="small" tone="warn">
              {tr("app.queue.waiting")}
            </Txt>
          )}
        </View>
      ))}
    </Screen>
  );
}
