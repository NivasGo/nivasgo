import { errorMessage } from "@nivasgo/i18n";
import * as Linking from "expo-linking";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Pressable, View } from "react-native";
import {
  ChannelChoice,
  CodeInput,
  ResendCode,
  EmailInput,
  Field,
  MobileInput,
  PasswordInput,
  TermsSwitch,
} from "@/auth-fields";
import { safeReturnPath } from "@/links";
import { useLocale } from "@/locale";
import { useSession, type Failure, type Finish } from "@/session";
import { color } from "@/theme";
import { Button, Txt } from "@/ui";

const WEB_URL = process.env.EXPO_PUBLIC_WEB_URL ?? "http://localhost:3100";

type Outcome = Failure | { finish: Finish } | null;
const isFailure = (r: Outcome): r is Failure => !!r && "code" in r;

/**
 * Log in: "Mobile | Email" (docs/adr/0022, amended 2026-12-05). Mobile: mobile + password, which sends no
 * SMS; "Use a code instead" sends a 6-digit code, and a number with no account goes on to "Finish
 * creating your account". Email: email + password. Anything wrong is "Mobile number (Email) or password
 * is incorrect"; "Forgot password?" opens the reset page on the web (a code to the mobile, or a link).
 * With mobile login off (MOBILE_LOGIN_ENABLED, the default; docs/adr/0036 §2) it is email + password only.
 */
export function LoginFlow({ mode }: { mode: "tenant" | "owner" }) {
  const { locale, tr } = useLocale();
  const session = useSession();
  const { next } = useLocalSearchParams<{ next?: string }>();
  const returnTo = safeReturnPath(next);
  const [channel, setChannel] = useState<"phone" | "email">("phone");
  const [withCode, setWithCode] = useState(false);
  const [step, setStep] = useState<"id" | "code">("id");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [sentAt, setSentAt] = useState(0);
  const [askTerms, setAskTerms] = useState(false);
  const [terms, setTerms] = useState(false);
  const [finish, setFinish] = useState<Finish | null>(null);
  const [busy, setBusy] = useState(false);
  // A message is in the language it was made in: it is dropped when the language changes.
  const [shown, setShown] = useState<{ message: string; locale: string } | null>(null);
  const error = shown && shown.locale === locale ? shown.message : null;
  const setError = (message: string | null) => setShown(message ? { message, locale } : null);
  const e164 = `+91${phone}`;
  const via = session.mobileLogin ? channel : "email";

  async function run(fn: () => Promise<Outcome>, onOk?: (r: Outcome) => void) {
    setBusy(true);
    setError(null);
    const r = await fn();
    setBusy(false);
    if (isFailure(r)) {
      if (r.code === "terms_not_accepted") setAskTerms(true);
      setError(
        via === "phone" && r.code === "login_failed"
          ? tr("login.mobilePasswordIncorrect")
          : errorMessage(locale, r.code, r.retryAfter),
      );
    } else onOk?.(r);
  }

  // Right under the button it belongs to (never after the links below it).
  const errorView = error ? (
    <Txt tone="danger" accessibilityRole="alert">
      {error}
    </Txt>
  ) : null;

  if (finish) return <FinishAccountView token={finish.token} shown={`+91 ${phone}`} mode={mode} />;

  return (
    <View style={{ gap: 12 }}>
      {session.mobileLogin && step === "id" && (
        <ChannelChoice
          value={channel}
          onChange={(c) => {
            setChannel(c);
            setWithCode(false);
            setError(null);
          }}
        />
      )}
      {via === "email" ? (
        <>
          <EmailInput value={email} onChange={setEmail} />
          <PasswordInput value={password} onChange={setPassword} />
          <Button
            label={tr("login")}
            disabled={busy}
            onPress={() =>
              !email.includes("@")
                ? setError(tr("auth.need.email"))
                : !password
                  ? setError(tr("auth.need.password"))
                  : run(() => session.passwordLogin({ email }, password))
            }
          />
          {errorView}
          <Pressable
            style={{ minHeight: 44, justifyContent: "center", alignSelf: "center" }}
            accessibilityRole="link"
            onPress={() => void Linking.openURL(`${WEB_URL}/forgot-password?via=email`)}
          >
            <Txt weight="semibold" style={{ color: color.ink }}>
              {tr("password.forgot")}
            </Txt>
          </Pressable>
        </>
      ) : !withCode ? (
        <>
          <MobileInput value={phone} onChange={setPhone} />
          <PasswordInput value={password} onChange={setPassword} />
          <Button
            label={tr("login")}
            disabled={busy}
            onPress={() =>
              phone.length !== 10
                ? setError(tr("auth.need.phone"))
                : !password
                  ? setError(tr("auth.need.password"))
                  : run(() => session.passwordLogin({ phone: e164 }, password))
            }
          />
          {errorView}
          <Pressable
            style={{ minHeight: 44, justifyContent: "center", alignSelf: "center" }}
            accessibilityRole="link"
            onPress={() => void Linking.openURL(`${WEB_URL}/forgot-password?via=mobile`)}
          >
            <Txt weight="semibold" style={{ color: color.ink }}>
              {tr("password.forgot")}
            </Txt>
          </Pressable>
          <View style={{ gap: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: color.line }}>
            <Txt size="small" tone="muted">
              {tr("login.noPasswordYet")}
            </Txt>
            <Button
              label={tr("login.useCode")}
              kind="secondary"
              testID="use-code"
              onPress={() => (setWithCode(true), setError(null))}
            />
          </View>
        </>
      ) : step === "id" ? (
        <>
          <MobileInput value={phone} onChange={setPhone} />
          <Button
            label={tr("login.sendOtp")}
            disabled={busy}
            onPress={() =>
              phone.length !== 10
                ? setError(tr("auth.need.phone"))
                : run(
                    () => session.requestCode(e164, locale),
                    () => {
                      setStep("code");
                      setSentAt(Date.now());
                    },
                  )
            }
          />
          {errorView}
        </>
      ) : (
        <>
          <Txt size="small" tone="muted">
            {tr("login.codeSent", { phone: `+91 ${phone}` })}
          </Txt>
          <CodeInput value={code} onChange={setCode} />
          {askTerms && <TermsSwitch value={terms} onChange={setTerms} />}
          <Button
            label={tr("login.verify")}
            disabled={busy}
            onPress={() =>
              code.length !== 6
                ? setError(tr("auth.need.code"))
                : run(
                    () =>
                      session.verifyCode({
                        phone: e164,
                        code,
                        acceptTerms: terms,
                        language: locale,
                      }),
                    (r) => {
                      if (r && "finish" in r) setFinish(r.finish);
                    },
                  )
            }
          />
          {errorView}
          <View
            style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}
          >
            <Pressable
              style={{ minHeight: 44, justifyContent: "center" }}
              onPress={() => (setStep("id"), setCode(""))}
              accessibilityRole="button"
            >
              <Txt style={{ color: color.ink }}>{tr("login.changeNumber")}</Txt>
            </Pressable>
            <ResendCode
              sentAt={sentAt}
              disabled={busy}
              onResend={() =>
                run(
                  () => session.requestCode(e164, locale),
                  () => setSentAt(Date.now()),
                )
              }
            />
          </View>
        </>
      )}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 4,
          flexWrap: "wrap",
          justifyContent: "center",
          paddingTop: 8,
          borderTopWidth: 1,
          borderTopColor: color.line,
        }}
      >
        <Txt tone="muted">{tr("login.noAccount")}</Txt>
        <Pressable
          style={{ minHeight: 44, justifyContent: "center" }}
          accessibilityRole="link"
          onPress={() =>
            router.push(
              `/signup?mode=${mode}${returnTo ? `&next=${encodeURIComponent(returnTo)}` : ""}`,
            )
          }
        >
          <Txt weight="semibold" style={{ color: color.ink }}>
            {tr("signup")}
          </Txt>
        </Pressable>
      </View>
    </View>
  );
}

/** "Finish creating your account": a name; an email with a password (owners give both). */
function FinishAccountView({
  token,
  shown,
  mode,
}: {
  token: string;
  shown: string;
  mode: "tenant" | "owner";
}) {
  const { locale, tr } = useLocale();
  const session = useSession();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [terms, setTerms] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const owner = mode === "owner";

  async function submit() {
    setBusy(true);
    setError(null);
    const r = await session.finishAccount({
      token,
      name: name.trim(),
      email: email.trim() || undefined,
      password: password || undefined,
      acceptTerms: terms,
      language: locale,
    });
    setBusy(false);
    if (r) setError(errorMessage(locale, r.code, r.retryAfter));
  }

  return (
    <View style={{ gap: 12 }}>
      <Txt weight="bold" size="lead" accessibilityRole="header">
        {tr("finish.title")}
      </Txt>
      <Txt size="small" tone="muted">
        {tr("finish.verified", { id: shown })}
      </Txt>
      <Field
        label="signup.name"
        value={name}
        onChangeText={setName}
        maxLength={80}
        autoComplete="name"
      />
      <EmailInput
        value={email}
        onChange={setEmail}
        label={owner ? "auth.emailLabel" : "signup.emailOptional"}
      />
      <PasswordInput
        value={password}
        onChange={setPassword}
        isNew
        label={owner || email.trim() ? "password" : "signup.passwordOptional"}
      />
      <TermsSwitch value={terms} onChange={setTerms} />
      <Button
        label={tr("finish.submit")}
        disabled={
          busy ||
          !terms ||
          name.trim().length < 2 ||
          (owner && (!email.trim() || !password)) ||
          (!!email.trim() && !password)
        }
        onPress={submit}
      />
      {error && (
        <Txt tone="danger" accessibilityRole="alert">
          {error}
        </Txt>
      )}
    </View>
  );
}
