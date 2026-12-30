import { errorMessage } from "@nivasgo/i18n";
import { problemCode, totpConfirm, totpDisable, totpEnroll, totpVerify } from "@nivasgo/api-client";
import * as Linking from "expo-linking";
import { useState } from "react";
import { View } from "react-native";
import { CodeInput, Field } from "@/auth-fields";
import { useLocale } from "@/locale";
import { useSession } from "@/session";
import { useMetrics } from "@/theme";
import { Button, Txt } from "@/ui";

/**
 * Account (owners, wardens and staff): the optional authenticator app. On a phone the authenticator usually
 * runs on the same phone, so instead of a QR code there is "Open in authenticator app" (the otpauth:// link)
 * and the key to type in. The secret is shown once and never stored on the device.
 */
export function AuthenticatorSettings() {
  const { locale, tr } = useLocale();
  const m = useMetrics();
  const session = useSession();
  const mfa = session.user?.mfa;
  const [enrolment, setEnrolment] = useState<{ uri: string; secret: string } | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [removing, setRemoving] = useState(false);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!mfa?.optional) return null;

  const call = async <T,>(fn: () => Promise<T | null>): Promise<T | null> => {
    setBusy(true);
    setError(null);
    try {
      return await fn();
    } finally {
      setBusy(false);
    }
  };
  const fail = (e: unknown) => setError(errorMessage(locale, problemCode(e)));

  const start = () =>
    call(async () => {
      const r = await session.withAuth((client) => totpEnroll({ client }));
      if (r?.data) setEnrolment({ uri: r.data.otpauth_uri, secret: r.data.secret });
      else if (r) fail(r.error);
      return null;
    });
  const confirm = () =>
    call(async () => {
      const r = await session.withAuth((client) => totpConfirm({ client, body: { code } }));
      if (r?.data) {
        setEnrolment(null);
        setCode("");
        setCodes(r.data.recovery_codes);
        await session.refreshMe();
      } else if (r) fail(r.error);
      return null;
    });
  const remove = () =>
    call(async () => {
      const r = await session.withAuth((client) => totpDisable({ client, body: { code } }));
      if (r?.data) {
        setRemoving(false);
        setCode("");
        await session.refreshMe();
      } else if (r) fail(r.error);
      return null;
    });

  return (
    <View style={{ gap: m.sm }} testID="authenticator">
      <Txt size="h3" weight="bold" accessibilityRole="header">
        {tr("account.mfa.title")}
      </Txt>
      {codes ? (
        <>
          <Txt size="small" tone="muted">
            {tr("mfa.recoveryHelp")}
          </Txt>
          <Field
            label="mfa.recoveryTitle"
            value={codes.join("\n")}
            editable={false}
            multiline
            selectTextOnFocus
            testID="recovery-codes"
          />
          <Button label={tr("mfa.continue")} onPress={() => setCodes(null)} />
        </>
      ) : mfa.enrolled ? (
        <>
          <Txt size="small" tone="muted">
            {tr("account.mfa.on")}
          </Txt>
          {removing ? (
            <>
              <Txt size="small" tone="muted">
                {tr("account.mfa.removeHelp")}
              </Txt>
              <CodeInput value={code} onChange={setCode} />
              <Button
                kind="secondary"
                label={tr("account.mfa.remove")}
                onPress={() => void remove()}
                disabled={busy || code.length !== 6}
              />
            </>
          ) : (
            <Button
              kind="secondary"
              label={tr("account.mfa.remove")}
              onPress={() => setRemoving(true)}
            />
          )}
        </>
      ) : enrolment ? (
        <>
          <Txt size="small" tone="muted">
            {tr("mfa.mobileEnrolHelp")}
          </Txt>
          <Button
            kind="secondary"
            label={tr("mfa.openApp")}
            onPress={() => void Linking.openURL(enrolment.uri).catch(() => undefined)}
          />
          <Field label="mfa.secret" value={enrolment.secret} editable={false} selectTextOnFocus />
          <CodeInput value={code} onChange={setCode} />
          <Button
            label={tr("mfa.confirm")}
            onPress={() => void confirm()}
            disabled={busy || code.length !== 6}
          />
        </>
      ) : (
        <>
          <Txt size="small" tone="muted">
            {tr("account.mfa.help")}
          </Txt>
          <Button
            kind="secondary"
            label={tr("account.mfa.add")}
            onPress={() => void start()}
            disabled={busy}
          />
        </>
      )}
      {error && (
        <Txt size="small" tone="warn" accessibilityRole="alert">
          {error}
        </Txt>
      )}
    </View>
  );
}

/** Owner mode after logging in, for people who added an authenticator app: its code (or a recovery code). */
export function VerifyAuthenticator() {
  const { locale, tr } = useLocale();
  const m = useMetrics();
  const session = useSession();
  const [recovery, setRecovery] = useState(false);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const verify = async () => {
    setBusy(true);
    setError(null);
    const r = await session.withAuth((client) =>
      totpVerify({ client, body: recovery ? { recovery_code: code.trim() } : { code } }),
    );
    setBusy(false);
    if (r?.data) await session.refreshMe();
    else if (r) setError(errorMessage(locale, problemCode(r.error)));
  };

  return (
    <View style={{ gap: m.md }}>
      <Txt size="h3" weight="bold" accessibilityRole="header">
        {tr("mfa.verifyTitle")}
      </Txt>
      <Txt tone="secondary">{tr("owner.verify.help")}</Txt>
      {recovery ? (
        <Field label="login.code" value={code} onChangeText={setCode} autoCapitalize="none" />
      ) : (
        <CodeInput value={code} onChange={setCode} />
      )}
      <Button
        label={tr("login.verify")}
        onPress={() => void verify()}
        disabled={busy || code.length < 6}
      />
      <Button
        kind="secondary"
        label={tr("mfa.useRecovery")}
        onPress={() => {
          setRecovery(!recovery);
          setCode("");
        }}
      />
      {error && (
        <Txt size="small" tone="warn" accessibilityRole="alert">
          {error}
        </Txt>
      )}
    </View>
  );
}
