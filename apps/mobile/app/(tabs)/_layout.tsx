import { Tabs } from "expo-router";
import { useLocale } from "@/locale";
import { color, font } from "@/theme";

/** Tenant mode: Home · Search · Shortlist · Account (docs/design layout: bottom navigation). */
export default function TabsLayout() {
  const { locale, tr } = useLocale();
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: color["teal-700"],
        tabBarInactiveTintColor: color["ink-600"],
        tabBarLabelStyle: { ...font(locale, "medium", 12), lineHeight: undefined },
        tabBarIconStyle: { display: "none" },
        tabBarStyle: { minHeight: 56, borderTopColor: color.line },
        tabBarItemStyle: { justifyContent: "center" },
      }}
    >
      <Tabs.Screen name="index" options={{ title: tr("nav.home") }} />
      <Tabs.Screen name="search" options={{ title: tr("nav.search") }} />
      <Tabs.Screen name="bookings" options={{ title: tr("nav.bookings") }} />
      <Tabs.Screen name="shortlist" options={{ title: tr("nav.saved") }} />
      <Tabs.Screen name="account" options={{ title: tr("nav.account") }} />
    </Tabs>
  );
}
