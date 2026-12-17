import { localeNames } from "@nivasgo/i18n";
import { Redirect, router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useApiStatus } from "@/api";
import { safeReturnPath } from "@/links";
import { LoginFlow } from "@/LoginFlow";
import { Logo } from "@/Logo";
import { useLocale } from "@/locale";
import { useOffline } from "@/offline";
import { AuthenticatorSettings } from "@/Authenticator";
import { PasswordSettings } from "@/PasswordSettings";
import { VerifyEmailBanner } from "@/VerifyBanner";
import { Row } from "@/screen";
import { useSession } from "@/session";
import { color, font, tokens, TEXT_SCALING } from "@/theme";

type Mode = "tenant" | "owner";
const OPERATOR_ROLES = ["owner", "warden", "staff"];

// Log in with a code to a mobile, or with email + password (docs/adr/0022). One app, two modes: tenants
// find a bed, owners run their PG.
export default function LoginScreen() {
  const { locale, setLocale, tr } = useLocale();
  const session = useSession();
  const api = useApiStatus();
  const other = locale === "en" ? "te" : "en";
  // The API badge is for developers; people see it only when the server can't be reached.
  const showStatus = __DEV__ || (api !== null && api.state !== "connected");
  const [mode, setMode] = useState<Mode>("tenant");

  const { items: queued } = useOffline();
  const user = session.user;
  const { next } = useLocalSearchParams<{ next?: string }>();
  const returnTo = safeReturnPath(next);
  const logout = () => {
    const waiting = queued.filter((x) => x.state === "waiting").length;
    if (!waiting) return void session.logout();
    // Queued owner actions are discarded at logout (nothing of the account stays on the phone): say so.
    Alert.alert(tr("logout"), tr("app.queue.logoutWarning", { n: waiting }), [
      { text: tr("account.cancel"), style: "cancel" },
      { text: tr("logout"), style: "destructive", onPress: () => void session.logout() },
    ]);
  };
  const isOperator = !!user?.grants.some((g) => OPERATOR_ROLES.includes(g.role));

  // Came here from a link to an owner screen: once logged in, go back to it (the request with its sheet open).
  if (user && returnTo) return <Redirect href={returnTo as never} />;

  return (
    <SafeAreaView style={styles.screen}>
      <View style={styles.topBar}>
        <View style={styles.brand}>
          <Logo />
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${tr("language.switch")}: ${localeNames[other]}`}
          onPress={() => setLocale(other)}
          style={styles.langButton}
        >
          <Text {...TEXT_SCALING} style={[font(other, "medium"), styles.ink]}>
            {localeNames[other]}
          </Text>
        </Pressable>
      </View>

      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        {!session.ready ? (
          <ActivityIndicator color={color.ink} />
        ) : user ? (
          <>
            <Text
              {...TEXT_SCALING}
              style={[font(locale, "bold", "h3"), styles.ink]}
              testID="logged-in-as"
            >
              {tr("login.loggedInAs", { name: user.name ?? user.phone })}
            </Text>
            <VerifyEmailBanner owner={isOperator} />
            <Text {...TEXT_SCALING} style={[font(locale, "medium", "small"), styles.muted]}>
              {tr("login.yourRoles")}
            </Text>
            <Text {...TEXT_SCALING} style={[font(locale), styles.ink]}>
              {user.grants.map((g) => tr(`role.${g.role}`)).join(", ")}
            </Text>
            <Text {...TEXT_SCALING} style={[font(locale, "semibold"), styles.ink]}>
              {tr(isOperator ? "mode.owner" : "mode.tenant")}
            </Text>
            {isOperator && (
              <Pressable
                style={[styles.primary]}
                onPress={() => router.replace("/owner")}
                accessibilityRole="button"
              >
                <Text
                  {...TEXT_SCALING}
                  style={[font(locale, "semibold"), { color: color.surface }]}
                >
                  {tr("app.mode.owner")}
                </Text>
              </Pressable>
            )}
            <View style={styles.menu}>
              <Row label={tr("nav.bookings")} onPress={() => router.push("/bookings")} />
              <Row label={tr("cp.mine")} onPress={() => router.push("/account/complaints")} />
              <Row label={tr("review.mine")} onPress={() => router.push("/account/reviews")} />
              <Row
                label={tr("app.notifications.title")}
                onPress={() => router.push("/account/notifications")}
              />
              <Row label={tr("account.data")} onPress={() => router.push("/account/privacy")} />
            </View>
            <PasswordSettings />
            <AuthenticatorSettings />
            <Pressable style={[styles.secondary]} onPress={logout} accessibilityRole="button">
              <Text {...TEXT_SCALING} style={[font(locale, "semibold"), styles.ink]}>
                {tr("logout")}
              </Text>
            </Pressable>
          </>
        ) : (
          <>
            <Text {...TEXT_SCALING} style={[font(locale, "bold", "h2"), styles.ink]}>
              {tr("login.title")}
            </Text>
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
                    {...TEXT_SCALING}
                    style={[
                      font(locale, mode === m ? "semibold" : "regular"),
                      { color: mode === m ? color.surface : color.ink },
                    ]}
                  >
                    {tr(m === "tenant" ? "mode.tenant" : "mode.owner")}
                  </Text>
                </Pressable>
              ))}
            </View>

            <LoginFlow mode={mode} />
          </>
        )}

        {showStatus && (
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
                      ? color.available
                      : api
                        ? color.danger
                        : color["ink-muted"],
                },
              ]}
            />
            <Text
              {...TEXT_SCALING}
              style={[
                font(locale, "medium", "small"),
                {
                  color:
                    api?.state === "connected"
                      ? color["ink-hover"]
                      : api
                        ? color.danger
                        : color["ink-muted"],
                },
              ]}
            >
              {api === null
                ? tr("api.checking")
                : api.state === "connected"
                  ? `${tr("api.connected")} · v${api.version}`
                  : __DEV__
                    ? `${tr("api.unreachable")} · ${api.reason}`
                    : tr("api.unreachable")}
            </Text>
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: color.surface },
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
  langButton: {
    minHeight: tokens.touchTarget,
    minWidth: tokens.touchTarget,
    justifyContent: "center",
    paddingHorizontal: 8,
  },
  ink: { color: color.ink },
  muted: { color: color["ink-muted"] },
  body: { padding: 20, gap: 12 },
  tabs: { flexDirection: "row", gap: 8, marginVertical: 4 },
  tab: {
    flex: 1,
    minHeight: tokens.touchTarget,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: tokens.radius.control,
    backgroundColor: color["surface-subtle"],
  },
  tabSelected: { backgroundColor: color.ink },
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
  input: { flex: 1, color: color.ink },
  termsRow: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: tokens.touchTarget },
  primary: {
    height: tokens.touchTarget,
    borderRadius: tokens.radius.control,
    backgroundColor: color.ink,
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
  menu: {
    borderWidth: 1,
    borderColor: color.line,
    borderRadius: tokens.radius.control,
    overflow: "hidden",
  },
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
  statusOk: { backgroundColor: color["surface-subtle"], borderColor: color["surface-subtle"] },
  statusOff: { backgroundColor: color.surface, borderColor: color.line },
  dot: { width: 8, height: 8, borderRadius: tokens.radius.control },
});
