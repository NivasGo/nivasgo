import { errorMessage, localeNames } from "@nivasgo/i18n";
import { router } from "expo-router";
import { useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useApiStatus } from "@/api";
import { useLocale } from "@/locale";
import { useSession } from "@/session";
import { color, font, tokens } from "@/theme";

type Mode = "tenant" | "owner";
const OPERATOR_ROLES = ["owner", "warden", "staff"];

// Phone OTP login. One app, two modes: tenants find a bed, owners run their PG.
export default function LoginScreen() {
  const { locale, setLocale, tr } = useLocale();
  const session = useSession();
  const api = useApiStatus();
  const other = locale === "en" ? "te" : "en";
  const [mode, setMode] = useState<Mode>("tenant");
  const [step, setStep] = useState<"phone" | "code">("phone");
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [terms, setTerms] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const e164 = `+91${phone.replace(/\D/g, "")}`;

  async function run(
    action: () => Promise<{ code: string; retryAfter?: number } | null>,
    onOk?: () => void,
  ) {
    setBusy(true);
    setError(null);
    const failure = await action();
    setBusy(false);
    if (failure) setError(errorMessage(locale, failure.code, failure.retryAfter));
    else onOk?.();
  }

  const user = session.user;
  const isOperator = !!user?.grants.some((g) => OPERATOR_ROLES.includes(g.role));

  return (
    <SafeAreaView style={styles.screen}>
      <View style={styles.topBar}>
        <View style={styles.brand}>
          <View style={styles.mark} />
          <Text style={[font("en", "bold", 19), styles.ink]}>NivasGo</Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${tr("language.switch")}: ${localeNames[other]}`}
          onPress={() => setLocale(other)}
          style={styles.langButton}
        >
          <Text style={[font(other, "medium"), styles.ink]}>{localeNames[other]}</Text>
        </Pressable>
      </View>

      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        {!session.ready ? (
          <ActivityIndicator color={color["teal-700"]} />
        ) : user ? (
          <>
            <Text style={[font(locale, "bold", 22), styles.ink]} testID="logged-in-as">
              {tr("login.loggedInAs", { name: user.name ?? user.phone })}
            </Text>
            <Text style={[font(locale, "medium", 12), styles.muted]}>{tr("login.yourRoles")}</Text>
            <Text style={[font("en"), styles.ink]}>
              {user.grants.map((g) => g.role).join(", ")}
            </Text>
            <Text style={[font(locale, "semibold"), styles.ink]}>
              {tr(isOperator ? "mode.owner" : "mode.tenant")}
            </Text>
            {user.grants.some((g) => g.role === "owner" || g.role === "warden") && (
              <Pressable
                style={[styles.primary]}
                onPress={() => router.push("/owner/requests")}
                accessibilityRole="button"
              >
                <Text style={[font(locale, "semibold"), { color: color.ground }]}>
                  {tr("owner.requestsTitle")}
                </Text>
              </Pressable>
            )}
            <Pressable
              style={[styles.secondary]}
              onPress={() => void session.logout()}
              accessibilityRole="button"
            >
              <Text style={[font(locale, "semibold"), styles.ink]}>{tr("logout")}</Text>
            </Pressable>
          </>
        ) : (
          <>
            <Text style={[font(locale, "bold", 24), styles.ink]}>{tr("login.title")}</Text>
            <View style={styles.tabs} accessibilityRole="tablist">
              {(["tenant", "owner"] as const).map((m) => (
                <Pressable
                  key={m}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: mode === m }}
                  onPress={() => setMode(m)}
                  style={[styles.tab, mode === m && styles.tabSelected]}
                >
                  <Text
                    style={[
                      font(locale, mode === m ? "semibold" : "regular"),
                      { color: mode === m ? color["teal-800"] : color["ink-600"] },
                    ]}
                  >
                    {tr(m === "tenant" ? "mode.tenant" : "mode.owner")}
                  </Text>
                </Pressable>
              ))}
            </View>

            {step === "phone" ? (
              <>
                <Text style={[font(locale, "medium", 12), styles.muted]}>{tr("login.phone")}</Text>
                <View style={styles.inputRow}>
                  <Text style={[font("en", "medium"), styles.ink]}>+91</Text>
                  <TextInput
                    keyboardType="phone-pad"
                    autoComplete="tel"
                    maxLength={10}
                    value={phone}
                    onChangeText={(v) => setPhone(v.replace(/\D/g, ""))}
                    placeholder="98765 43210"
                    placeholderTextColor={color["ink-600"]}
                    style={[font("en"), styles.input]}
                    accessibilityLabel={tr("login.phone")}
                  />
                </View>
                <Pressable
                  disabled={busy || phone.length !== 10}
                  style={[styles.primary, (busy || phone.length !== 10) && styles.disabled]}
                  onPress={() =>
                    run(
                      () => session.requestCode(e164, locale),
                      () => setStep("code"),
                    )
                  }
                  accessibilityRole="button"
                >
                  <Text style={[font(locale, "semibold", 15), { color: color.ground }]}>
                    {tr("login.sendOtp")}
                  </Text>
                </Pressable>
              </>
            ) : (
              <>
                <Text style={[font(locale, "regular", 12), styles.muted]}>
                  {tr("login.codeSent", { phone: `+91 ${phone}` })}
                </Text>
                <View style={styles.inputRow}>
                  <TextInput
                    keyboardType="number-pad"
                    autoComplete="sms-otp"
                    textContentType="oneTimeCode"
                    maxLength={6}
                    value={code}
                    onChangeText={(v) => setCode(v.replace(/\D/g, ""))}
                    style={[font("en", "semibold", 18), styles.input, { letterSpacing: 6 }]}
                    accessibilityLabel={tr("login.code")}
                  />
                </View>
                <View style={styles.termsRow}>
                  <Switch
                    value={terms}
                    onValueChange={setTerms}
                    trackColor={{ true: color["teal-700"] }}
                    accessibilityLabel={tr("login.acceptTerms")}
                  />
                  <Text style={[font(locale, "regular", 12), styles.ink, { flex: 1 }]}>
                    {tr("login.acceptTerms")}
                  </Text>
                </View>
                <Pressable
                  disabled={busy || code.length !== 6}
                  style={[styles.primary, (busy || code.length !== 6) && styles.disabled]}
                  onPress={() => run(() => session.verifyCode(e164, code, terms, locale))}
                  accessibilityRole="button"
                >
                  <Text style={[font(locale, "semibold", 15), { color: color.ground }]}>
                    {tr("login.verify")}
                  </Text>
                </Pressable>
                <Pressable
                  style={styles.link}
                  onPress={() => setStep("phone")}
                  accessibilityRole="button"
                >
                  <Text style={[font(locale, "medium"), { color: color["teal-700"] }]}>
                    {tr("login.changeNumber")}
                  </Text>
                </Pressable>
              </>
            )}
            {error && (
              <Text
                accessibilityRole="alert"
                style={[font(locale, "regular", 12), { color: color.danger }]}
              >
                {error}
              </Text>
            )}
          </>
        )}

        <View
          testID="api-status"
          accessibilityRole="text"
          style={[styles.status, api?.state === "connected" ? styles.statusOk : styles.statusOff]}
        >
          <View
            style={[
              styles.dot,
              {
                backgroundColor:
                  api?.state === "connected"
                    ? color["available-dot"]
                    : api
                      ? color.danger
                      : color["ink-600"],
              },
            ]}
          />
          <Text
            style={[
              font(locale, "medium", 12),
              {
                color:
                  api?.state === "connected"
                    ? color["teal-800"]
                    : api
                      ? color.danger
                      : color["ink-600"],
              },
            ]}
          >
            {api === null
              ? tr("api.checking")
              : api.state === "connected"
                ? `${tr("api.connected")} · v${api.version}`
                : `${tr("api.unreachable")} · ${api.reason}`}
          </Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: color.ground },
  topBar: {
    height: 56,
    paddingHorizontal: 16,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderBottomWidth: 1,
    borderBottomColor: color.line,
  },
  brand: { flexDirection: "row", alignItems: "center", gap: 8 },
  mark: { width: 26, height: 26, borderRadius: 7, backgroundColor: color["teal-700"] },
  langButton: {
    minHeight: tokens.touchTarget,
    minWidth: tokens.touchTarget,
    justifyContent: "center",
    paddingHorizontal: 8,
  },
  ink: { color: color["ink-900"] },
  muted: { color: color["ink-600"] },
  body: { padding: 16, gap: 12 },
  tabs: { flexDirection: "row", gap: 8, marginVertical: 4 },
  tab: {
    flex: 1,
    minHeight: tokens.touchTarget,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: tokens.radius.control,
    borderWidth: 1,
    borderColor: color["line-input"],
  },
  tabSelected: { backgroundColor: color["teal-50"], borderColor: color["teal-700"] },
  inputRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    height: tokens.touchTarget,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: color["line-input"],
    borderRadius: tokens.radius.control,
  },
  input: { flex: 1, color: color["ink-900"] },
  termsRow: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: tokens.touchTarget },
  primary: {
    height: tokens.touchTarget,
    borderRadius: tokens.radius.control,
    backgroundColor: color["teal-700"],
    alignItems: "center",
    justifyContent: "center",
  },
  secondary: {
    height: tokens.touchTarget,
    borderRadius: tokens.radius.control,
    borderWidth: 1,
    borderColor: color["line-input"],
    alignItems: "center",
    justifyContent: "center",
  },
  link: { minHeight: tokens.touchTarget, justifyContent: "center" },
  disabled: { opacity: 0.6 },
  status: {
    marginTop: 8,
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: tokens.radius.chip,
    borderWidth: 1,
  },
  statusOk: { backgroundColor: color["teal-50"], borderColor: color["teal-50"] },
  statusOff: { backgroundColor: color.ground, borderColor: color.line },
  dot: { width: 8, height: 8, borderRadius: 4 },
});
