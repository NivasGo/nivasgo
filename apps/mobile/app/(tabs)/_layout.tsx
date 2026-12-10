import { Tabs } from "expo-router";
import { Text } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useLocale } from "@/locale";
import { tabIcon } from "@/TabIcon";
import { color, font, TEXT_SCALING } from "@/theme";

/**
 * Tenant mode: Home · Search · Bookings · Saved · Account, icon over name like the owner bar (current tab on a coral-tint pill). The tab test ids
 * are for the device tests (apps/mobile/.maestro).
 */
export default function TabsLayout() {
  const { locale, tr } = useLocale();
  const { bottom } = useSafeAreaInsets();
  // A name may take two lines (Telugu "సేవ్ చేసినవి"); it is never cut with "…".
  const label = ({ focused, children }: { focused: boolean; children: string }) => (
    <Text
      {...TEXT_SCALING}
      numberOfLines={2}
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
        // Telugu names can take two lines ("సేవ్ చేసినవి"): the bar is taller then, so no name is cut.
        tabBarStyle: {
          height: (locale === "te" ? 88 : 70) + bottom,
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
          title: tr("nav.saved"),
          tabBarLabel: label,
          tabBarIcon: tabIcon("star"),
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
