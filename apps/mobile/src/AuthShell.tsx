import { router } from "expo-router";
import type { MessageKey } from "@nivasgo/i18n";
import type { ReactNode } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { FooterLinks } from "@/FooterLinks";
import { LanguageSelector } from "@/LanguageSelector";
import { Logo } from "@/Logo";
import { useLocale } from "@/locale";
import { color, makeStyles, tokens } from "@/theme";
import { Txt } from "@/ui";

/**
 * Frame of log in, sign up and Account on phones (app follows web PR 255, canvas 2026-12-19): a dark header (title,
 * one line, and a back button when `back`) with the form on a white rounded sheet over it; `footer` sits at the
 * bottom, then the legal and help links. The tenant screens sit under the tab navigator's NivasGo header and bar;
 * `standalone` (the owner's Account, opened from the owner menu) has no navigator, so it draws its own logo row
 * with the language selector.
 */
export function AuthShell({
  title,
  subtitle,
  children,
  footer,
  back = false,
  standalone = false,
}: {
  title: MessageKey;
  subtitle?: MessageKey;
  /** A back button before the logo (screens opened from a menu, such as the owner's Account). */
  back?: boolean;
  /** No NivasGo header or tab bar around this screen: draw the logo row here. */
  standalone?: boolean;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const { tr } = useLocale();
  const st = useSt();
  const goBack = () => (router.canGoBack() ? router.back() : router.navigate("/"));
  return (
    <SafeAreaView style={st.screen} edges={standalone ? ["top"] : []}>
      <ScrollView
        contentContainerStyle={st.scroll}
        keyboardShouldPersistTaps="handled"
        // iOS: room for the keyboard, so Log in can scroll above it (it sat under the keyboard in Telugu on a 375pt phone).
        automaticallyAdjustKeyboardInsets
        style={{ backgroundColor: color.surface }}
      >
        <View style={st.header}>
          {standalone && (
            <View style={st.topBar}>
              <Logo onDark />
              <LanguageSelector onDark />
            </View>
          )}
          <View style={st.titleRow}>
            {back && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={tr("app.back")}
                onPress={goBack}
                style={st.backButton}
                testID="auth-back"
              >
                <Txt size="h3" style={{ color: color.surface }}>
                  ‹
                </Txt>
              </Pressable>
            )}
            <Txt
              weight="bold"
              size="h2"
              accessibilityRole="header"
              style={{ color: color.surface, flex: 1 }}
            >
              {tr(title)}
            </Txt>
          </View>
          {subtitle && <Txt style={{ color: color["on-ink-muted"] }}>{tr(subtitle)}</Txt>}
        </View>
        <View style={st.sheet}>
          {children}
          {footer && <View style={st.footer}>{footer}</View>}
          {!standalone && <FooterLinks />}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const useSt = makeStyles((m) => ({
  screen: { flex: 1, backgroundColor: color.ink },
  scroll: { flexGrow: 1, backgroundColor: color.ink },
  header: {
    backgroundColor: color.ink,
    paddingHorizontal: m.gutter,
    paddingTop: m.lg,
    paddingBottom: m.sp(32),
    gap: m.xs,
  },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: m.sm,
  },
  titleRow: { flexDirection: "row", alignItems: "center", gap: m.sm },
  backButton: {
    minHeight: tokens.touchTarget,
    minWidth: tokens.touchTarget,
    justifyContent: "center",
    alignItems: "center",
    marginLeft: -m.sm,
  },
  sheet: {
    flexGrow: 1,
    marginTop: -m.lg,
    backgroundColor: color.surface,
    borderTopLeftRadius: tokens.radius.hero,
    borderTopRightRadius: tokens.radius.hero,
    paddingHorizontal: m.gutter,
    paddingTop: m.xl,
    paddingBottom: m.sp(32),
    gap: m.lg,
  },
  footer: { marginTop: "auto", gap: m.md, paddingTop: m.sm },
}));
