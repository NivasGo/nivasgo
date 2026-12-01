import { useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { localeNames } from "@nivasgo/i18n";
import { useApiStatus } from "@/api";
import { useLocale } from "@/locale";
import { color, font, tokens } from "@/theme";

type Mode = "tenant" | "owner";

// Login shell (no auth yet). One app, two modes: tenants find a bed, owners run their PG.
export default function LoginScreen() {
  const { locale, setLocale, tr } = useLocale();
  const [mode, setMode] = useState<Mode>("tenant");
  const api = useApiStatus();
  const other = locale === "en" ? "te" : "en";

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

      <View style={styles.body}>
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

        <Text style={[font(locale, "medium", 12), { color: color["ink-600"] }]}>
          {tr("login.phone")}
        </Text>
        <View style={styles.phoneRow}>
          <Text style={[font("en", "medium"), styles.ink]}>+91</Text>
          <TextInput
            keyboardType="phone-pad"
            maxLength={10}
            placeholder="98765 43210"
            placeholderTextColor={color["ink-600"]}
            style={[font("en"), styles.phoneInput]}
            accessibilityLabel={tr("login.phone")}
          />
        </View>
        <Pressable
          disabled
          style={[styles.primary, styles.disabled]}
          accessibilityState={{ disabled: true }}
        >
          <Text style={[font(locale, "semibold", 15), { color: color.ground }]}>
            {tr("login.sendOtp")}
          </Text>
        </Pressable>
        <Text style={[font(locale, "regular", 12), { color: color["ink-600"] }]}>
          {tr("login.notYet")}
        </Text>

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
      </View>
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
  phoneRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    height: tokens.touchTarget,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: color["line-input"],
    borderRadius: tokens.radius.control,
  },
  phoneInput: { flex: 1, color: color["ink-900"] },
  primary: {
    height: tokens.touchTarget,
    borderRadius: tokens.radius.control,
    backgroundColor: color["teal-700"],
    alignItems: "center",
    justifyContent: "center",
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
  statusOk: { backgroundColor: color["teal-50"], borderColor: color["teal-50"] },
  statusOff: { backgroundColor: color.ground, borderColor: color.line },
  dot: { width: 8, height: 8, borderRadius: 4 },
});
