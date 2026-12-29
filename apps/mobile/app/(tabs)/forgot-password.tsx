import { errorMessage } from "@nivasgo/i18n";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Pressable, View } from "react-native";
import {
  ChannelChoice,
  CodeInput,
  EmailInput,
  MobileInput,
  PasswordInput,
  ResendCode,
} from "@/auth-fields";
import { AuthShell } from "@/AuthShell";
import { useLocale } from "@/locale";
import { useSession, type Failure } from "@/session";
import { tokens, useMetrics } from "@/theme";
import { Button, Txt } from "@/ui";

/**
 * "Forgot password?" inside the app (never the browser): Email sends a reset link (it opens the app's Reset
 * password screen through App Links), Mobile (only while mobile login is on, docs/adr/0036 §2) sends a 6-digit
 * code, then a new password logs you in. The same answer whether or not there is an account.
 */
export default function ForgotPasswordScreen() {
  const { locale, tr } = useLocale();
  const m = useMetrics();
  const session = useSession();
  const { via } = useLocalSearchParams<{ via?: string }>();
  const [channel, setChannel] = useState<"phone" | "email">(
    session.mobileLogin && via === "mobile" ? "phone" : "email",
  );
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [sent, setSent] = useState(false);
  const [sentAt, setSentAt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const e164 = `+91${phone}`;

  async function run(call: () => Promise<Failure | null>, onOk: () => void) {
    setBusy(true);
    setError(null);
    const r = await call();
    setBusy(false);
    if (r) setError(errorMessage(locale, r.code, r.retryAfter));
    else onOk();
  }
  const sendCode = () =>
    run(
      () => session.forgotPassword({ phone: e164 }, locale),
      () => {
        setSent(true);
        setSentAt(Date.now());
      },
    );

  const errorView = error ? (
    <Txt tone="danger" accessibilityRole="alert">
      {error}
    </Txt>
  ) : null;

  let body;
  if (sent && channel === "email") {
    body = <Txt accessibilityRole="text">{tr("password.linkSent")}</Txt>;
  } else if (channel === "email") {
    body = (
      <>
        <Txt size="small" tone="muted">
          {tr("password.forgotHelp")}
        </Txt>
        <EmailInput value={email} onChange={setEmail} />
        <Button
          label={tr("password.sendLink")}
          disabled={busy}
          onPress={() =>
            !email.includes("@")
              ? setError(tr("auth.need.email"))
              : run(
                  () => session.forgotPassword({ email }, locale),
                  () => setSent(true),
                )
          }
        />
        {errorView}
      </>
    );
  } else if (!sent) {
    body = (
      <>
        <Txt size="small" tone="muted">
          {tr("password.forgotMobileHelp")}
        </Txt>
        <MobileInput value={phone} onChange={setPhone} />
        <Button
          label={tr("login.sendOtp")}
          disabled={busy}
          onPress={() => (phone.length !== 10 ? setError(tr("auth.need.phone")) : sendCode())}
        />
        {errorView}
      </>
    );
  } else {
    body = (
      <>
        <Txt size="small" tone="muted">
          {tr("password.resetCodeHelp", { phone: `+91 ${phone}` })}
        </Txt>
        <CodeInput value={code} onChange={setCode} />
        <PasswordInput value={password} onChange={setPassword} label="password.new" isNew />
        <Button
          label={tr("password.reset")}
          disabled={busy}
          onPress={() =>
            code.length !== 6
              ? setError(tr("auth.need.code"))
              : !password
                ? setError(tr("auth.need.password"))
                : run(
                    () => session.resetWithCode(e164, code, password),
                    () => router.navigate("/"),
                  )
          }
        />
        {errorView}
        <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between" }}>
          <Pressable
            style={{ minHeight: tokens.touchTarget, justifyContent: "center" }}
            accessibilityRole="button"
            onPress={() => {
              setSent(false);
              setCode("");
              setError(null);
            }}
          >
            <Txt weight="semibold">{tr("login.changeNumber")}</Txt>
          </Pressable>
          <ResendCode sentAt={sentAt} onResend={() => void sendCode()} disabled={busy} />
        </View>
      </>
    );
  }

  return (
    <AuthShell title="password.reset" back>
      <View style={{ gap: m.md }}>
        {!sent && session.mobileLogin && (
          <ChannelChoice
            value={channel}
            onChange={(c) => {
              setChannel(c);
              setError(null);
            }}
          />
        )}
        {body}
      </View>
    </AuthShell>
  );
}
