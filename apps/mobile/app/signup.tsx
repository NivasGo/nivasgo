import { errorMessage } from "@nivasgo/i18n";
import * as Linking from "expo-linking";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  CodeInput,
  EmailInput,
  Field,
  MobileInput,
  PasswordInput,
  TermsSwitch,
} from "@/auth-fields";
import { useLocale } from "@/locale";
import { useSession } from "@/session";
import { color } from "@/theme";
import { Button, Txt } from "@/ui";

const WEB_URL = process.env.EXPO_PUBLIC_WEB_URL ?? "http://localhost:3100";

/**
 * Sign up: name, mobile (verified with a code on this screen), email. A number that already has an
 * account just logs in. Owners need an email (a listing goes live once mobile and email are verified)
 * and continue to adding their PG.
 */
export default function SignupScreen() {
  const { mode: rawMode } = useLocalSearchParams<{ mode?: string }>();
  const mode = rawMode === "owner" ? "owner" : "tenant";
  const { locale, tr } = useLocale();
  const session = useSession();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [checkEmail, setCheckEmail] = useState(false);
  const [terms, setTerms] = useState(false);
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const valid =
    name.trim().length >= 2 &&
    phone.length === 10 &&
    terms &&
    (mode === "tenant" || !!email.trim()) &&
    ((mode === "tenant" && !email.trim()) || !!password);

  async function send() {
    setBusy(true);
    setError(null);
    const r = await session.requestCode(`+91${phone}`, locale);
    setBusy(false);
    if (r) setError(errorMessage(locale, r.code, r.retryAfter));
    else setSent(true);
  }

  async function verify() {
    setBusy(true);
    setError(null);
    const r = await session.verifyCode({
      phone: `+91${phone}`,
      code,
      acceptTerms: terms,
      language: locale,
      profile: {
        name: name.trim(),
        email: email.trim() || undefined,
        password: password || undefined,
      },
    });
    setBusy(false);
    if (r && "code" in r) return setError(errorMessage(locale, r.code, r.retryAfter));
    if (email.trim()) return setCheckEmail(true); // never says whether the address had an account
    done();
  }

  function done() {
    if (mode === "owner") void Linking.openURL(`${WEB_URL}/list-your-pg`);
    router.replace(mode === "owner" ? "/login" : "/");
  }

  if (checkEmail) {
    return (
      <SafeAreaView style={st.screen} edges={["top", "bottom"]}>
        <View style={st.pad}>
          <Txt weight="bold" size="h3" accessibilityRole="header">
            {tr("signup.checkEmail")}
          </Txt>
          <Txt>{tr("signup.checkEmailText", { email: email.trim() })}</Txt>
          <Button label={tr("signup.continue")} onPress={done} />
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={st.screen} edges={["top", "bottom"]}>
      <ScrollView contentContainerStyle={st.pad} keyboardShouldPersistTaps="handled">
        <Txt weight="bold" size="h3" accessibilityRole="header">
          {tr(mode === "owner" ? "signup.ownerTitle" : "signup.title")}
        </Txt>
        <Field
          label="signup.name"
          value={name}
          onChangeText={setName}
          maxLength={80}
          autoComplete="name"
        />
        <MobileInput value={phone} onChange={setPhone} editable={!sent} />
        <EmailInput
          value={email}
          onChange={setEmail}
          label={mode === "owner" ? "auth.emailLabel" : "signup.emailOptional"}
          editable={!sent}
        />
        {/* One code proves the mobile; the password is how they log in from then on. */}
        <PasswordInput
          value={password}
          onChange={setPassword}
          isNew
          label={mode === "owner" || email.trim() ? "password" : "signup.passwordOptional"}
        />
        {mode === "owner" && (
          <Txt size="small" tone="muted">
            {tr("signup.ownerEmailHelp")}
          </Txt>
        )}
        <TermsSwitch value={terms} onChange={setTerms} />
        {sent && (
          <>
            <Txt size="small" tone="muted">
              {tr("login.codeSent", { phone: `+91 ${phone}` })}
            </Txt>
            <CodeInput value={code} onChange={setCode} />
          </>
        )}
        {error && (
          <Txt tone="danger" accessibilityRole="alert">
            {error}
          </Txt>
        )}
        {sent ? (
          <Button
            label={tr("login.verify")}
            disabled={busy || code.length !== 6}
            onPress={verify}
          />
        ) : (
          <Button label={tr("login.sendOtp")} disabled={busy || !valid} onPress={send} />
        )}
        <View style={st.row}>
          <Txt tone="muted">{tr("signup.haveAccount")}</Txt>
          <Pressable
            style={st.link}
            accessibilityRole="link"
            onPress={() => router.replace("/login")}
          >
            <Txt weight="semibold" style={{ color: color.ink }}>
              {tr("login")}
            </Txt>
          </Pressable>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const st = StyleSheet.create({
  screen: { flex: 1, backgroundColor: color.surface },
  pad: { padding: 16, gap: 12 },
  row: { flexDirection: "row", alignItems: "center", gap: 4, flexWrap: "wrap" },
  link: { minHeight: 44, justifyContent: "center" },
});
