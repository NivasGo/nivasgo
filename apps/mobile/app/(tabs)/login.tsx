import { Redirect, router, useLocalSearchParams } from "expo-router";
import { ActivityIndicator, Alert, Pressable, Text, View } from "react-native";
import { useApiStatus } from "@/api-status";
import { safeReturnPath } from "@/links";
import { LegalFooter } from "@/LegalFooter";
import { LoginFlow } from "@/LoginFlow";
import { AuthShell } from "@/AuthShell";
import { useLocale } from "@/locale";
import { useOffline } from "@/offline";
import { AuthenticatorSettings } from "@/Authenticator";
import { PasswordSettings } from "@/PasswordSettings";
import { VerifyEmailBanner } from "@/VerifyBanner";
import { Row } from "@/screen";
import { useSession } from "@/session";
import { color, makeStyles, tokens, TEXT_SCALING, useType } from "@/theme";
import { Button, Txt } from "@/ui";

const OPERATOR_ROLES = ["owner", "warden", "staff"];

// Log in with a code to a mobile, or with email + password (docs/adr/0022). One app, two modes: tenants
// find a bed, owners run their PG.
export default function LoginScreen() {
  const { locale, tr } = useLocale();
  const styles = useStyles();
  const type = useType();
  const session = useSession();
  const api = useApiStatus();
  // The API badge is for developers; people see it only when the server can't be reached.
  const showStatus = __DEV__ || (api !== null && api.state !== "connected");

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

  if (session.ready && !user) {
    const nextQuery = returnTo ? `&next=${encodeURIComponent(returnTo)}` : "";
    return (
      <AuthShell
        title="login.welcome"
        subtitle="login.welcomeShort"
        footer={
          <>
            <Button
              kind="secondary"
              label={tr("login.createAccount")}
              onPress={() => router.push(`/signup?mode=tenant${nextQuery}`)}
              testID="login-create-account"
            />
            <View style={styles.ownRow}>
              <Txt size="small" tone="muted">
                {tr("login.ownQuestion")}
              </Txt>
              <Pressable
                style={styles.link}
                accessibilityRole="link"
                onPress={() => router.push(`/signup?mode=owner${nextQuery}`)}
              >
                <Txt weight="semibold" size="small" style={{ color: color["accent-text"] }}>
                  {tr("listYourPg")}
                </Txt>
              </Pressable>
            </View>
            {showStatus && <ApiBadge />}
          </>
        }
      >
        <LoginFlow mode="tenant" />
      </AuthShell>
    );
  }

  if (!session.ready) {
    return (
      <AuthShell title="nav.account">
        <ActivityIndicator color={color.ink} />
      </AuthShell>
    );
  }

  // Account: the same dark header and white sheet as log in (Srini, app parity 2026-12-22).
  return (
    <AuthShell title="nav.account">
      {user && (
        <>
          <Text
            {...TEXT_SCALING}
            style={[type(locale, "bold", "h3"), styles.ink]}
            testID="logged-in-as"
          >
            {tr("login.loggedInAs", { name: user.name ?? user.phone })}
          </Text>
          <VerifyEmailBanner owner={isOperator} />
          <Text {...TEXT_SCALING} style={[type(locale, "medium", "small"), styles.muted]}>
            {tr("login.yourRoles")}
          </Text>
          <Text {...TEXT_SCALING} style={[type(locale), styles.ink]}>
            {user.grants.map((g) => tr(`role.${g.role}`)).join(", ")}
          </Text>
          <Text {...TEXT_SCALING} style={[type(locale, "semibold"), styles.ink]}>
            {tr(isOperator ? "mode.owner" : "mode.tenant")}
          </Text>
          {isOperator && (
            <Pressable
              style={[styles.primary]}
              onPress={() => router.replace("/owner")}
              accessibilityRole="button"
              testID="owner-mode"
            >
              <Text {...TEXT_SCALING} style={[type(locale, "semibold"), { color: color.surface }]}>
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
              testID="account-notifications"
            />
            <Row label={tr("account.data")} onPress={() => router.push("/account/privacy")} />
          </View>
          <PasswordSettings />
          <AuthenticatorSettings />
          <Pressable style={[styles.secondary]} onPress={logout} accessibilityRole="button">
            <Text {...TEXT_SCALING} style={[type(locale, "semibold"), styles.ink]}>
              {tr("logout")}
            </Text>
          </Pressable>
        </>
      )}
      {showStatus && <ApiBadge />}
      <LegalFooter />
    </AuthShell>
  );
}

/** Shows whether the server can be reached (developers always; people only when it cannot). */
function ApiBadge() {
  const { locale, tr } = useLocale();
  const styles = useStyles();
  const type = useType();
  const api = useApiStatus();
  return (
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
          type(locale, "medium", "small"),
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
  );
}

const useStyles = makeStyles((m) => ({
  screen: { flex: 1, backgroundColor: color.surface },
  topBar: {
    height: m.tx(56),
    paddingHorizontal: m.lg,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderBottomWidth: 1,
    borderBottomColor: color.line,
  },
  brand: { flexDirection: "row", alignItems: "center", gap: m.sm },
  langButton: {
    minHeight: tokens.touchTarget,
    minWidth: tokens.touchTarget,
    justifyContent: "center",
    paddingHorizontal: m.sm,
  },
  ink: { color: color.ink },
  muted: { color: color["ink-muted"] },
  body: { padding: m.sp(20), gap: m.md },
  tabs: { flexDirection: "row", gap: m.sm, marginVertical: m.xs },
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
    gap: m.sm,
    height: m.tx(tokens.touchTarget),
    paddingHorizontal: m.md,
    borderWidth: 1,
    borderColor: color["line-input"],
    borderRadius: tokens.radius.control,
  },
  input: { flex: 1, color: color.ink },
  termsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: m.sm,
    minHeight: tokens.touchTarget,
  },
  primary: {
    height: m.tx(tokens.touchTarget),
    borderRadius: tokens.radius.control,
    backgroundColor: color.ink,
    alignItems: "center",
    justifyContent: "center",
  },
  secondary: {
    height: m.tx(tokens.touchTarget),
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
  ownRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: m.xs,
    flexWrap: "wrap",
  },
  disabled: { opacity: 0.6 },
  status: {
    marginTop: m.sm,
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: m.sm,
    paddingHorizontal: m.md,
    paddingVertical: m.sp(6),
    borderRadius: tokens.radius.chip,
    borderWidth: 1,
  },
  statusOk: { backgroundColor: color["surface-subtle"], borderColor: color["surface-subtle"] },
  statusOff: { backgroundColor: color.surface, borderColor: color.line },
  dot: { width: m.tx(8), height: m.tx(8), borderRadius: tokens.radius.control },
}));
