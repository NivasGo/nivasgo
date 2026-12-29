import {
  getNotificationSettings,
  problemCode,
  updateNotificationSettings,
  type NotificationSettings,
} from "@nivasgo/api-client";
import { errorMessage, type MessageKey } from "@nivasgo/i18n";
import { useEffect, useState } from "react";
import { Platform, View } from "react-native";
import { useLocale } from "@/locale";
import { usePush } from "@/push";
import { Note, Screen, useScreenStyles } from "@/screen";
import { useSession } from "@/session";
import { Button, Chip, StateView, Txt } from "@/ui";

type Category = NotificationSettings["preferences"][number]["category"];
const CATEGORIES: Category[] = ["bookings", "payments", "owner_ops", "reviews"];

/**
 * Alerts on this phone: switch pushes on (the phone asks for permission), choose which kinds come as a
 * push, and quiet hours (10 PM–7 AM; urgent messages such as login codes still come). Security messages
 * can't be switched off.
 */
export default function NotificationScreen() {
  const { locale, tr } = useLocale();
  const s = useScreenStyles();
  const { withAuth } = useSession();
  const push = usePush();
  const [n, setN] = useState<NotificationSettings | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    withAuth((client) => getNotificationSettings({ client })).then((r) => r?.data && setN(r.data));
  }, [withAuth]);

  const save = async (next: NotificationSettings) => {
    setN(next);
    const r = await withAuth((client) => updateNotificationSettings({ client, body: next }));
    setMsg(r?.data ? tr("app.saved") : errorMessage(locale, problemCode(r?.error)));
  };
  const pushOn = (c: Category) =>
    n?.preferences.find((p) => p.category === c && p.channel === "push_expo")?.enabled ?? true;
  const toggle = (c: Category) =>
    n &&
    void save({
      ...n,
      preferences: [
        ...n.preferences.filter((p) => !(p.category === c && p.channel === "push_expo")),
        { category: c, channel: "push_expo", enabled: !pushOn(c) },
      ],
    });

  return (
    <Screen title={tr("app.notifications.title")}>
      <View style={s.card}>
        <Txt weight="semibold">{tr("app.push.title")}</Txt>
        <Txt size="small" tone="muted">
          {/* No iPhone alerts yet (phase 1): say so, never send people to a store. */}
          {push.state === "unsupported" && Platform.OS === "ios"
            ? tr("app.push.state.iphoneLater")
            : tr(`app.push.state.${push.state}` as MessageKey)}
        </Txt>
        {(push.state === "off" || push.state === "denied") && (
          <Button
            label={tr("app.push.enable")}
            onPress={() => void push.enable()}
            kind="secondary"
          />
        )}
      </View>
      {!n && <StateView state="loading" />}
      {n && (
        <>
          <View style={s.card}>
            <Txt weight="semibold">{tr("app.notifications.pushFor")}</Txt>
            <View style={s.rowWrap}>
              {CATEGORIES.map((c) => (
                <Chip
                  key={c}
                  label={tr(`app.notifications.cat.${c}` as MessageKey)}
                  selected={pushOn(c)}
                  onPress={() => toggle(c)}
                />
              ))}
            </View>
          </View>
          <View style={s.card}>
            <Chip
              label={tr("app.notifications.quiet", {
                from: n.quiet_hours_start.slice(0, 5),
                to: n.quiet_hours_end.slice(0, 5),
              })}
              selected={n.quiet_hours_enabled}
              onPress={() => void save({ ...n, quiet_hours_enabled: !n.quiet_hours_enabled })}
            />
            <Txt size="small" tone="muted">
              {tr("app.notifications.quietHelp")}
            </Txt>
          </View>
        </>
      )}
      {msg && <Note>{msg}</Note>}
    </Screen>
  );
}
