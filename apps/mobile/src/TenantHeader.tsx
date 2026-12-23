import { router, usePathname } from "expo-router";
import { Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import { NARROW_WIDTH } from "@/layout-core";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { CitySelector } from "@/CitySelector";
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
  const onHome = usePathname() === "/";
  const { width } = useWindowDimensions();
  return (
    <View style={[st.bar, { paddingTop: top }]} testID="tenant-header">
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={`NivasGo, ${tr("nav.home")}`}
        onPress={() => router.navigate("/")}
        style={st.logo}
        testID="header-logo"
      >
        <Logo height={onHome && width < NARROW_WIDTH ? 22 : undefined} />
      </Pressable>
      {onHome ? (
        <View style={st.right}>
          {/* Home only: the city sits beside the language control. */}
          <CitySelector compact />
          <LanguageSelector compact />
        </View>
      ) : (
        <LanguageSelector />
      )}
    </View>
  );
}

const st = StyleSheet.create({
  bar: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: tokens.layout.grid,
    paddingHorizontal: tokens.layout.gutterMobile,
    paddingBottom: tokens.layout.grid / 2,
    backgroundColor: color.surface,
    borderBottomWidth: 1,
    borderBottomColor: color.line,
  },
  // Never squeezed: when the logo and both pills do not fit one row (a big font), the pills drop under the logo.
  right: {
    marginLeft: "auto",
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.layout.grid / 2,
  },
  logo: { flexShrink: 0, minHeight: tokens.touchTarget, justifyContent: "center" },
});
