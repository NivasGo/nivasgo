import { router } from "expo-router";
import { Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { LanguageSelector } from "@/LanguageSelector";
import { Logo } from "@/Logo";
import { useLocale } from "@/locale";
import { color, tokens } from "@/theme";

/**
 * The header of every tenant screen (the five tabs, log in, sign up, Forgot password): the NivasGo logo (back
 * to Home) and the language selector. It is the tab navigator's header, so it stays fixed while the screen
 * scrolls, and it pads for the status bar itself (screens under it don't).
 */
export function TenantHeader() {
  const { tr } = useLocale();
  const { top } = useSafeAreaInsets();
  return (
    <View style={[st.bar, { paddingTop: top }]} testID="tenant-header">
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={`NivasGo, ${tr("nav.home")}`}
        onPress={() => router.navigate("/")}
        style={st.logo}
        testID="header-logo"
      >
        <Logo />
      </Pressable>
      <LanguageSelector />
    </View>
  );
}

const st = StyleSheet.create({
  bar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: tokens.layout.grid,
    paddingHorizontal: tokens.layout.gutterMobile,
    paddingBottom: tokens.layout.grid / 2,
    backgroundColor: color.surface,
    borderBottomWidth: 1,
    borderBottomColor: color.line,
  },
  logo: { minHeight: tokens.touchTarget, justifyContent: "center" },
});
