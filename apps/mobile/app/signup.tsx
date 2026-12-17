import { errorMessage, type MessageKey } from "@nivasgo/i18n";
import * as Linking from "expo-linking";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { EmailInput, Field, MobileInput, PasswordInput, TermsSwitch } from "@/auth-fields";
import { safeReturnPath } from "@/links";
import { useLocale } from "@/locale";
import { useSession } from "@/session";
import { color } from "@/theme";
import { Button, Txt } from "@/ui";

const WEB_URL = process.env.EXPO_PUBLIC_WEB_URL ?? "http://localhost:3100";

/**
 * Sign up by email (docs/adr/0036 §4): name, email, mobile (a contact number, not verified and not used to log
 * in), password; owners add "Property name or legal name". A new account is signed in at once and gets a
 * verify link; an email that already has an account is told so by email. "Check your email" either way.
 */
export default function SignupScreen() {
  const { mode: rawMode, next } = useLocalSearchParams<{ mode?: string; next?: string }>();
  // Where to go once signed in (an invite link, a listing): as on the web, only an in-app path.
  const returnTo = safeReturnPath(next);
  const mode = rawMode === "owner" ? "owner" : "tenant";
  const { locale, tr } = useLocale();
  const session = useSession();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [business, setBusiness] = useState("");
  const [checkEmail, setCheckEmail] = useState(false);
  const [terms, setTerms] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // What is still missing, in order: shown on the disabled button.
  const missing: MessageKey | null =
    name.trim().length < 2
      ? "auth.need.name"
      : !email.includes("@")
        ? "auth.need.email"
        : phone.length !== 10
          ? "auth.need.phone"
          : password.length < 8
            ? "auth.need.password"
            : mode === "owner" && business.trim().length < 3
              ? "auth.need.businessName"
              : !terms
                ? "auth.need.terms"
                : null;

  async function create() {
    setBusy(true);
    setError(null);
    const r = await session.signUp({
      name: name.trim(),
      email: email.trim(),
      phone: `+91${phone}`,
      password,
      acceptTerms: terms,
      language: locale,
      businessName: mode === "owner" ? business.trim() : undefined,
    });
    setBusy(false);
    if (r) return setError(errorMessage(locale, r.code, r.retryAfter));
    setCheckEmail(true); // never says whether the address had an account
  }

  function done() {
    if (mode === "owner" && session.user) void Linking.openURL(`${WEB_URL}/list-your-pg`);
    if (!session.user)
      return router.replace(returnTo ? `/login?next=${encodeURIComponent(returnTo)}` : "/login");
    if (returnTo) return router.replace(returnTo as never);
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
        <EmailInput value={email} onChange={setEmail} />
        <View style={{ gap: 4 }}>
          <MobileInput value={phone} onChange={setPhone} />
          <Txt size="small" tone="muted">
            {tr("signup.mobileHelp")}
          </Txt>
        </View>
        <PasswordInput value={password} onChange={setPassword} isNew />
        {mode === "owner" && (
          <View style={{ gap: 4 }}>
            <Field
              label="signup.businessName"
              value={business}
              onChangeText={setBusiness}
              maxLength={80}
              autoComplete="organization"
            />
            <Txt size="small" tone="muted">
              {tr("signup.businessNameHelp")}
            </Txt>
          </View>
        )}
        <TermsSwitch value={terms} onChange={setTerms} />
        {error && (
          <Txt tone="danger" accessibilityRole="alert">
            {error}
          </Txt>
        )}
        <Button
          label={missing ? tr(missing) : tr("signup.create")}
          disabled={busy || missing !== null}
          onPress={create}
          testID="signup-create"
        />
        <View style={st.row}>
          <Txt tone="muted">{tr("signup.haveAccount")}</Txt>
          <Pressable
            style={st.link}
            accessibilityRole="link"
            onPress={() =>
              router.replace(returnTo ? `/login?next=${encodeURIComponent(returnTo)}` : "/login")
            }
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
