import { Tabs } from "expo-router";
import { Text } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useLocale } from "@/locale";
import { tabIcon } from "@/TabIcon";
import { color, font, TEXT_SCALING } from "@/theme";

/**
 * Tenant mode: Home · Search · Bookings · Shortlist · Account, icon over name like the owner bar (current tab on a coral-tint pill). The tab test ids
 * are for the device tests (apps/mobile/.maestro).
 */
export default function TabsLayout() {
  const { locale, tr } = useLocale();
  const { bottom } = useSafeAreaInsets();
  // Every name stays on one line, in Telugu too (Srini, 2026-12-10): the names are short enough at 360dp,
  // checked on the emulator (docs/qa/2026-12-10-followups/C-tabbar/).
  const label = ({ focused, children }: { focused: boolean; children: string }) => (
    <Text
      {...TEXT_SCALING}
      numberOfLines={1}
      style={[
        font(locale, focused ? "semibold" : "medium", "label"),
        {
          textAlign: "center",
          lineHeight: undefined,
          color: focused ? color.ink : color["ink-muted"],
        },
      ]}
    >
      {children}
    </Text>
  );
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: color.ink,
        tabBarInactiveTintColor: color["ink-muted"],
        tabBarLabelStyle: { ...font(locale, "medium", "label"), lineHeight: undefined },
        // Five one-word labels share the width: at the phone's largest font they were cut to "Hom…", "Sear…"
        // (ci-largefont screenshots, 2026-12-04). The tab bar keeps its size, as iOS tab bars do; every
        // screen's own text still follows the font setting.
        tabBarAllowFontScaling: false,
        tabBarStyle: {
          height: 70 + bottom,
          paddingBottom: bottom,
          borderTopColor: color.line,
          paddingTop: 6,
        },
        tabBarItemStyle: { justifyContent: "center", gap: 2 },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: tr("nav.home"),
          tabBarLabel: label,
          tabBarIcon: tabIcon("home"),
          tabBarButtonTestID: "tab-index",
        }}
      />
      <Tabs.Screen
        name="search"
        options={{
          title: tr("nav.search"),
          tabBarLabel: label,
          tabBarIcon: tabIcon("search"),
          tabBarButtonTestID: "tab-search",
        }}
      />
      <Tabs.Screen
        name="bookings"
        options={{
          title: tr("nav.bookings"),
          tabBarLabel: label,
          tabBarIcon: tabIcon("calendar"),
          tabBarButtonTestID: "tab-bookings",
        }}
      />
      <Tabs.Screen
        name="shortlist"
        options={{
          title: tr("nav.shortlist"),
          tabBarLabel: label,
          tabBarIcon: tabIcon("heart"),
          tabBarButtonTestID: "tab-shortlist",
        }}
      />
      <Tabs.Screen
        name="account"
        options={{
          title: tr("nav.account"),
          tabBarLabel: label,
          tabBarIcon: tabIcon("user"),
          tabBarButtonTestID: "tab-account",
        }}
      />
    </Tabs>
  );
}
