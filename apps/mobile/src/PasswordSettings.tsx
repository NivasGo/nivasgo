import { errorMessage } from "@nivasgo/i18n";
import { problemCode, retryAfter, setMyPassword } from "@nivasgo/api-client";
import { useState } from "react";
import { View } from "react-native";
import { PasswordInput } from "@/auth-fields";
import { useReauth } from "@/ConfirmItsYou";
import { useLocale } from "@/locale";
import { useSession } from "@/session";
import { useMetrics } from "@/theme";
import { Button, Txt } from "@/ui";

/**
 * "Set password" / "Change password" on the Account tab. If this login is more than 10 minutes old the
 * API asks for "Confirm it's you" (password, or a code to my own mobile) first. Other devices are logged
 * out; I'm told by email and SMS.
 */
export function PasswordSettings() {
  const { locale, tr } = useLocale();
  const m = useMetrics();
  const session = useSession();
  const reauth = useReauth();
  const hasPassword = !!session.user?.has_password;
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const title = hasPassword ? "password.change" : "password.set";

  const save = async () => {
    setBusy(true);
    setError(null);
    const r = await reauth.run((client) =>
      setMyPassword({ client, body: { password, current_password: null, phone_code: null } }),
    );
    setBusy(false);
    if (!r) return;
    if (r.error) return setError(errorMessage(locale, problemCode(r.error), retryAfter(r.error)));
    setPassword("");
    setOpen(false);
    setSaved(true);
    await session.refreshMe();
  };

  return (
    <View style={{ gap: m.sm }}>
      <Txt size="h3" weight="bold" accessibilityRole="header">
        {tr("password")}
      </Txt>
      <Txt size="small" tone="muted">
        {tr(hasPassword ? "password.changeHelp" : "password.setHelp")}
      </Txt>
      {saved && <Txt tone="primary">{tr("password.saved")}</Txt>}
      {open ? (
        <>
          <PasswordInput value={password} onChange={setPassword} label="password.new" isNew />
          {error && (
            <Txt size="small" tone="warn" accessibilityRole="alert">
              {error}
            </Txt>
          )}
          <Button label={tr(title)} onPress={() => void save()} disabled={busy || !password} />
          <Button kind="secondary" label={tr("account.cancel")} onPress={() => setOpen(false)} />
        </>
      ) : (
        <Button kind="secondary" label={tr(title)} onPress={() => setOpen(true)} />
      )}
      {reauth.modal}
    </View>
  );
}
