import { router } from "expo-router";
import { localeNames, locales, type MessageKey } from "@nivasgo/i18n";
import type { ReactNode } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Logo } from "@/Logo";
import { useLocale } from "@/locale";
import { color, tokens } from "@/theme";
import { Txt } from "@/ui";

/** The language choice (English, Telugu, Hindi) as small chips; used on the dark auth header. */
export function LanguageChips() {
  const { locale, setLocale, tr } = useLocale();
  return (
    <View
      style={st.langRow}
      accessibilityRole="radiogroup"
      accessibilityLabel={tr("language.switch")}
    >
      {locales.map((l) => (
        <Pressable
          key={l}
          accessibilityRole="radio"
          accessibilityLabel={`${tr("language.switch")}: ${localeNames[l]}`}
          accessibilityState={{ selected: l === locale }}
          onPress={() => setLocale(l)}
          style={st.langButton}
        >
          <Txt
            weight={l === locale ? "bold" : "regular"}
            size="small"
            style={{ color: l === locale ? color.surface : color["on-ink-muted"] }}
          >
            {localeNames[l]}
          </Txt>
        </Pressable>
      ))}
    </View>
  );
}

/**
 * Frame of log in, sign up and Account on phones (app follows web PR 255, canvas 2026-12-19): a dark header (logo,
 * language, title, one line) with the form on a white rounded sheet over it; `footer` sits at the bottom.
 */
export function AuthShell({
  title,
  subtitle,
  children,
  footer,
  back = false,
}: {
  title: MessageKey;
  subtitle?: MessageKey;
  /** A back button before the logo (screens opened from a menu, such as the owner's Account). */
  back?: boolean;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const { tr } = useLocale();
  return (
    <SafeAreaView style={st.screen} edges={["top"]}>
      <ScrollView
        contentContainerStyle={st.scroll}
        keyboardShouldPersistTaps="handled"
        style={{ backgroundColor: color.surface }}
      >
        <View style={st.header}>
          <View style={st.topBar}>
            {back && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={tr("app.back")}
                onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))}
                style={st.langButton}
              >
                <Txt size="h3" style={{ color: color.surface }}>
                  ‹
                </Txt>
              </Pressable>
            )}
            <Logo onDark />
            <LanguageChips />
          </View>
          <Txt weight="bold" size="h2" accessibilityRole="header" style={{ color: color.surface }}>
            {tr(title)}
          </Txt>
          {subtitle && <Txt style={{ color: color["on-ink-muted"] }}>{tr(subtitle)}</Txt>}
        </View>
        <View style={st.sheet}>
          {children}
          {footer && <View style={st.footer}>{footer}</View>}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const st = StyleSheet.create({
  screen: { flex: 1, backgroundColor: color.ink },
  scroll: { flexGrow: 1, backgroundColor: color.ink },
  header: { backgroundColor: color.ink, paddingHorizontal: 20, paddingBottom: 32, gap: 4 },
  topBar: {
    minHeight: 56,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  langRow: { flexDirection: "row", alignItems: "center" },
  langButton: {
    minHeight: tokens.touchTarget,
    minWidth: tokens.touchTarget,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 6,
  },
  sheet: {
    flexGrow: 1,
    marginTop: -16,
    backgroundColor: color.surface,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 20,
    paddingTop: 24,
    paddingBottom: 32,
    gap: 16,
  },
  footer: { marginTop: "auto", gap: 12, paddingTop: 8 },
});
