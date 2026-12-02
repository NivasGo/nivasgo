import { errorMessage } from "@nivasgo/i18n";
import { router } from "expo-router";
import { useState } from "react";
import { Pressable, View } from "react-native";
import {
  ChannelChoice,
  CodeInput,
  EmailInput,
  Field,
  MobileInput,
  TermsSwitch,
} from "@/auth-fields";
import { useLocale } from "@/locale";
import { useSession, type Failure, type Finish } from "@/session";
import { color } from "@/theme";
import { Button, Txt } from "@/ui";

type Outcome = Failure | { finish: Finish } | null;
const isFailure = (r: Outcome): r is Failure => !!r && "code" in r;

/**
 * Log in with a code to a mobile or an email ("Mobile | Email"). Always "We've sent a code"; an
 * identifier with no account goes on to "Finish creating your account" (owners also give an email).
 */
export function LoginFlow({ mode }: { mode: "tenant" | "owner" }) {
  const { locale, tr } = useLocale();
  const session = useSession();
  const [channel, setChannel] = useState<"phone" | "email">("phone");
  const [step, setStep] = useState<"id" | "code">("id");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [askTerms, setAskTerms] = useState(false);
  const [terms, setTerms] = useState(false);
  const [finish, setFinish] = useState<(Finish & { shown: string }) | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const target = channel === "phone" ? { phone: `+91${phone}` } : { email: email.trim() };
  const shown = channel === "phone" ? `+91 ${phone}` : email.trim();
  const ready = channel === "phone" ? phone.length === 10 : /\S+@\S+\.\S+/.test(email);

  async function run(fn: () => Promise<Outcome>, onOk?: (r: Outcome) => void) {
    setBusy(true);
    setError(null);
    const r = await fn();
    setBusy(false);
    if (isFailure(r)) {
      if (r.code === "terms_not_accepted") setAskTerms(true);
      setError(errorMessage(locale, r.code, r.retryAfter));
    } else onOk?.(r);
  }

  if (finish) return <FinishAccountView finish={finish} mode={mode} />;

  return (
    <View style={{ gap: 12 }}>
      {step === "id" ? (
        <>
          <ChannelChoice value={channel} onChange={setChannel} />
          {channel === "phone" ? (
            <MobileInput value={phone} onChange={setPhone} />
          ) : (
            <EmailInput value={email} onChange={setEmail} />
          )}
          <Button
            label={tr("login.sendOtp")}
            disabled={busy || !ready}
            onPress={() =>
              run(
                () => session.requestCode(target, locale),
                () => setStep("code"),
              )
            }
          />
        </>
      ) : (
        <>
          <Txt size={12} tone="muted">
            {tr("login.codeSent", { phone: shown })}
          </Txt>
          <CodeInput value={code} onChange={setCode} />
          {askTerms && <TermsSwitch value={terms} onChange={setTerms} />}
          <Button
            label={tr("login.verify")}
            disabled={busy || code.length !== 6}
            onPress={() =>
              run(
                () => session.verifyCode({ target, code, acceptTerms: terms, language: locale }),
                (r) => {
                  if (r && "finish" in r) setFinish({ ...r.finish, shown });
                },
              )
            }
          />
          <Pressable
            style={{ minHeight: 44, justifyContent: "center" }}
            onPress={() => (setStep("id"), setCode(""))}
            accessibilityRole="button"
          >
            <Txt style={{ color: color["teal-700"] }}>
              {tr(channel === "phone" ? "login.changeNumber" : "auth.changeEmail")}
            </Txt>
          </Pressable>
        </>
      )}
      {error && (
        <Txt tone="danger" accessibilityRole="alert">
          {error}
        </Txt>
      )}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 4, flexWrap: "wrap" }}>
        <Txt tone="muted">{tr("login.noAccount")}</Txt>
        <Pressable
          style={{ minHeight: 44, justifyContent: "center" }}
          accessibilityRole="link"
          onPress={() => router.push(`/signup?mode=${mode}`)}
        >
          <Txt weight="semibold" style={{ color: color["teal-700"] }}>
            {tr("signup")}
          </Txt>
        </Pressable>
      </View>
    </View>
  );
}

/** "Finish creating your account": a name; a mobile + code if it started from an email; owners' email. */
function FinishAccountView({
  finish,
  mode,
}: {
  finish: Finish & { shown: string };
  mode: "tenant" | "owner";
}) {
  const { locale, tr } = useLocale();
  const session = useSession();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [phoneCode, setPhoneCode] = useState("");
  const [codeSent, setCodeSent] = useState(false);
  const [terms, setTerms] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const needsPhone = finish.needs.includes("phone");
  const askEmail = finish.verified === "phone";

  async function go(fn: () => Promise<Failure | null>, onOk?: () => void) {
    setBusy(true);
    setError(null);
    const r = await fn();
    setBusy(false);
    if (r) setError(errorMessage(locale, r.code, r.retryAfter));
    else onOk?.();
  }

  return (
    <View style={{ gap: 12 }}>
      <Txt weight="bold" size={18} accessibilityRole="header">
        {tr("finish.title")}
      </Txt>
      <Txt size={12} tone="muted">
        {tr("finish.verified", { id: finish.shown })}
      </Txt>
      <Field
        label="signup.name"
        value={name}
        onChangeText={setName}
        maxLength={80}
        autoComplete="name"
      />
      {askEmail && (
        <EmailInput
          value={email}
          onChange={setEmail}
          label={mode === "owner" ? "auth.emailLabel" : "signup.emailOptional"}
        />
      )}
      {needsPhone && (
        <>
          <Txt size={12} tone="muted">
            {tr("finish.addMobile")}
          </Txt>
          <MobileInput value={phone} onChange={setPhone} editable={!codeSent} />
          {codeSent && <CodeInput value={phoneCode} onChange={setPhoneCode} />}
        </>
      )}
      <TermsSwitch value={terms} onChange={setTerms} />
      {needsPhone && !codeSent ? (
        <Button
          label={tr("login.sendOtp")}
          disabled={busy || phone.length !== 10 || name.trim().length < 2}
          onPress={() =>
            go(
              () => session.requestCode({ phone: `+91${phone}` }, locale),
              () => setCodeSent(true),
            )
          }
        />
      ) : (
        <Button
          label={tr("finish.submit")}
          disabled={
            busy ||
            !terms ||
            name.trim().length < 2 ||
            (mode === "owner" && askEmail && !email.trim()) ||
            (needsPhone && phoneCode.length !== 6)
          }
          onPress={() =>
            go(() =>
              session.finishAccount({
                token: finish.token,
                name: name.trim(),
                email: askEmail ? email.trim() : undefined,
                phone: needsPhone ? `+91${phone}` : undefined,
                phoneCode: needsPhone ? phoneCode : undefined,
                acceptTerms: terms,
                language: locale,
              }),
            )
          }
        />
      )}
      {error && (
        <Txt tone="danger" accessibilityRole="alert">
          {error}
        </Txt>
      )}
    </View>
  );
}
