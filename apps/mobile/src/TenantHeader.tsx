import { router, usePathname } from "expo-router";
import { Pressable, useWindowDimensions, View } from "react-native";
import { NARROW_WIDTH } from "@/layout-core";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { CitySelector } from "@/CitySelector";
import { LanguageSelector } from "@/LanguageSelector";
import { Logo } from "@/Logo";
import { useLocale } from "@/locale";
import { color, makeStyles, tokens, useMetrics } from "@/theme";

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
  const st = useSt();
  const m = useMetrics();
  return (
    <View style={[st.bar, { paddingTop: top }]} testID="tenant-header">
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={`NivasGo, ${tr("nav.home")}`}
        onPress={() => router.navigate("/")}
        style={st.logo}
        testID="header-logo"
      >
        <Logo height={m.tx(onHome && width < NARROW_WIDTH ? 20 : 26)} />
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

const useSt = makeStyles((m) => ({
  bar: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: m.sm,
    paddingHorizontal: m.gutter,
    paddingBottom: m.xs,
    backgroundColor: color.surface,
    borderBottomWidth: 1,
    borderBottomColor: color.line,
  },
  // Never squeezed: when the logo and both pills do not fit one row (a big font), the pills drop under the logo.
  right: {
    marginLeft: "auto",
    flexDirection: "row",
    alignItems: "center",
    gap: m.xs,
  },
  logo: { flexShrink: 0, minHeight: tokens.touchTarget, justifyContent: "center" },
}));
