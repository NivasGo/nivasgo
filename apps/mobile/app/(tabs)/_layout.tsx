import { Tabs } from "expo-router";
import { useLocale } from "@/locale";
import { color, font } from "@/theme";

/**
 * Tenant mode: Home · Search · Shortlist · Account (docs/design layout: bottom navigation). The tab test ids
 * are for the device tests (apps/mobile/.maestro).
 */
export default function TabsLayout() {
  const { locale, tr } = useLocale();
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: color.ink,
        tabBarInactiveTintColor: color["ink-muted"],
        tabBarLabelStyle: { ...font(locale, "medium", "small"), lineHeight: undefined },
        tabBarIconStyle: { display: "none" },
        tabBarStyle: { minHeight: 56, borderTopColor: color.line },
        tabBarItemStyle: { justifyContent: "center" },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{ title: tr("nav.home"), tabBarButtonTestID: "tab-index" }}
      />
      <Tabs.Screen
        name="search"
        options={{ title: tr("nav.search"), tabBarButtonTestID: "tab-search" }}
      />
      <Tabs.Screen
        name="bookings"
        options={{ title: tr("nav.bookings"), tabBarButtonTestID: "tab-bookings" }}
      />
      <Tabs.Screen
        name="shortlist"
        options={{ title: tr("nav.saved"), tabBarButtonTestID: "tab-shortlist" }}
      />
      <Tabs.Screen
        name="account"
        options={{ title: tr("nav.account"), tabBarButtonTestID: "tab-account" }}
      />
    </Tabs>
  );
}
