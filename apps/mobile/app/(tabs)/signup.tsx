import { errorMessage, type MessageKey } from "@nivasgo/i18n";
import * as Linking from "expo-linking";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { AuthShell } from "@/AuthShell";
import { EmailInput, Field, MobileInput, PasswordInput, TermsSwitch } from "@/auth-fields";
import { safeReturnPath } from "@/links";
import { useLocale } from "@/locale";
import { useSession } from "@/session";
import { color, makeStyles, tokens, useMetrics } from "@/theme";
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
  const [mode, setMode] = useState<"tenant" | "owner">(rawMode === "owner" ? "owner" : "tenant");
  const { locale, tr } = useLocale();
  const st = useSt();
  const m = useMetrics();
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
  // What is missing, per field: shown under the field after the first tap on Create account (the button never
  // changes its label or switches off for it).
  const [tried, setTried] = useState(false);
  const need = {
    name: name.trim().length < 2 ? ("auth.need.name" as const) : null,
    email: !email.includes("@") ? ("auth.need.email" as const) : null,
    phone: phone.length !== 10 ? ("auth.need.phone" as const) : null,
    password: password.length < 8 ? ("auth.need.password" as const) : null,
    business:
      mode === "owner" && business.trim().length < 3 ? ("auth.need.businessName" as const) : null,
    terms: !terms ? ("auth.need.terms" as const) : null,
  };
  const shown = (k: keyof typeof need): MessageKey | null => (tried ? need[k] : null);

  async function create() {
    setTried(true);
    if (Object.values(need).some(Boolean)) return;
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
      return router.navigate(returnTo ? `/login?next=${encodeURIComponent(returnTo)}` : "/login");
    if (returnTo) return router.navigate(returnTo as never);
    router.navigate(mode === "owner" ? "/login" : "/");
  }

  if (checkEmail) {
    return (
      <SafeAreaView style={st.screen} edges={[]}>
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

  const toLogin = () =>
    router.navigate(returnTo ? `/login?next=${encodeURIComponent(returnTo)}` : "/login");
  return (
    <AuthShell
      title="signup.heading"
      back
      footer={
        <View style={st.row}>
          <Txt tone="muted">{tr("signup.haveAccount")}</Txt>
          <Pressable style={st.link} accessibilityRole="link" onPress={toLogin}>
            <Txt weight="semibold" style={{ color: color["accent-text"] }}>
              {tr("login")}
            </Txt>
          </Pressable>
        </View>
      }
    >
      <View style={{ gap: m.sm }}>
        <Txt weight="semibold">{tr("signup.iAm")}</Txt>
        <View style={st.choices} accessibilityRole="radiogroup">
          {(
            [
              ["tenant", "signup.tenantShort", "signup.tenantShortText"],
              ["owner", "signup.ownerShort", "signup.ownerShortText"],
            ] as const
          ).map(([k, title, text]) => (
            <Pressable
              key={k}
              accessibilityRole="radio"
              accessibilityState={{ selected: mode === k }}
              onPress={() => setMode(k)}
              style={[st.choice, mode === k && st.choiceOn]}
              testID={`signup-choice-${k}`}
            >
              <Txt weight="bold" size="small">
                {tr(title)}
              </Txt>
              <Txt size="small" tone="muted">
                {tr(text)}
              </Txt>
            </Pressable>
          ))}
        </View>
      </View>
      <Field
        label="signup.name"
        error={shown("name")}
        value={name}
        onChangeText={setName}
        maxLength={80}
        autoComplete="name"
      />
      <View style={{ gap: m.xs }}>
        <EmailInput value={email} onChange={setEmail} error={shown("email")} />
        <Txt size="small" tone="muted">
          {tr("signup.emailHint")}
        </Txt>
      </View>
      <View style={{ gap: m.xs }}>
        <MobileInput value={phone} onChange={setPhone} error={shown("phone")} />
        <Txt size="small" tone="muted">
          {tr("signup.mobileHint")}
        </Txt>
      </View>
      <PasswordInput value={password} onChange={setPassword} isNew error={shown("password")} />
      {mode === "owner" && (
        <View style={{ gap: m.xs }}>
          <Field
            label="signup.businessName"
            error={shown("business")}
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
      <TermsSwitch value={terms} onChange={setTerms} error={shown("terms")} />
      {error && (
        <Txt tone="danger" accessibilityRole="alert">
          {error}
        </Txt>
      )}
      <Button label={tr("signup.create")} disabled={busy} onPress={create} testID="signup-create" />
    </AuthShell>
  );
}

const useSt = makeStyles((m) => ({
  screen: { flex: 1, backgroundColor: color.surface },
  pad: { paddingHorizontal: m.edge, paddingVertical: m.lg, gap: m.md },
  row: { flexDirection: "row", alignItems: "center", gap: m.xs, flexWrap: "wrap" },
  link: { minHeight: tokens.touchTarget, justifyContent: "center" },
  choices: { flexDirection: "row", gap: m.sm },
  choice: {
    flex: 1,
    minHeight: m.tx(72),
    padding: m.md,
    gap: m.sp(2),
    justifyContent: "center",
    borderWidth: 1,
    borderColor: color["line-input"],
    borderRadius: tokens.radius.control,
  },
  choiceOn: { borderColor: color.ink, borderWidth: 2, backgroundColor: color["surface-subtle"] },
}));
