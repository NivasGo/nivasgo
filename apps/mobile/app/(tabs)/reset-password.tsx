import { errorMessage } from "@nivasgo/i18n";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { PasswordInput } from "@/auth-fields";
import { AuthShell } from "@/AuthShell";
import { useLocale } from "@/locale";
import { useSession } from "@/session";
import { useMetrics } from "@/theme";
import { Button, Txt } from "@/ui";

/**
 * The reset link from the email (https://<web domain>/reset-password?token=…) opens here through App Links
 * (src/links.ts). The token is read once into memory, removed from the route params at once and never logged;
 * the API checks it (single use, 30 minutes). Afterwards nobody is logged in: Log in with the new password.
 */
export default function ResetPasswordScreen() {
  const { locale, tr } = useLocale();
  const m = useMetrics();
  const session = useSession();
  const params = useLocalSearchParams<{ token?: string }>();
  // Keep the first token seen; then clear it from the route so it isn't left in navigation state.
  const [token] = useState(() => params.token ?? "");
  const [cleared, setCleared] = useState(false);
  if (!cleared && params.token) {
    setCleared(true);
    router.setParams({ token: undefined });
  }
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const linkError = token ? null : errorMessage(locale, "link_invalid");

  return (
    <AuthShell title="password.reset" back>
      <View style={{ gap: m.md }}>
        {done ? (
          <>
            <Txt>{tr("password.resetDone")}</Txt>
            <Button label={tr("login")} onPress={() => router.navigate("/login")} />
          </>
        ) : (
          <>
            <PasswordInput value={password} onChange={setPassword} label="password.new" isNew />
            <Button
              label={tr("password.reset")}
              disabled={busy || !token}
              onPress={() =>
                void (async () => {
                  if (!password) return setError(tr("auth.need.password"));
                  setBusy(true);
                  setError(null);
                  const r = await session.resetWithLink(token, password);
                  setBusy(false);
                  if (r) setError(errorMessage(locale, r.code, r.retryAfter));
                  else setDone(true);
                })()
              }
            />
            {(error ?? linkError) && (
              <Txt tone="danger" accessibilityRole="alert">
                {error ?? linkError}
              </Txt>
            )}
            {!token && (
              <Button
                label={tr("password.sendLink")}
                kind="secondary"
                onPress={() => router.navigate("/forgot-password")}
              />
            )}
          </>
        )}
      </View>
    </AuthShell>
  );
}
