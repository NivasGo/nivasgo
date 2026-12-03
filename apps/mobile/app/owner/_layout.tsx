import { Redirect, Tabs } from "expo-router";
import { VerifyAuthenticator } from "@/Authenticator";
import { useLocale } from "@/locale";
import { OwnerProvider, canSeeResidents, useOwner } from "@/owner";
import { Screen } from "@/screen";
import { useSession } from "@/session";
import { color, font } from "@/theme";

/**
 * Owner mode (docs/design/screens/ownerapp): Today · Requests · Beds · Rent · More. Staff get the bed map
 * only (first names, no personal data). Other owner screens open from these and keep the tab bar.
 */
function OwnerTabs() {
  const { locale, tr } = useLocale();
  const { role } = useOwner();
  const ops = canSeeResidents(role);
  const hidden = { href: null } as const;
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
      <Tabs.Screen name="index" options={ops ? { title: tr("oc.today") } : hidden} />
      <Tabs.Screen name="requests" options={ops ? { title: tr("app.owner.requests") } : hidden} />
      <Tabs.Screen name="beds" options={{ title: tr("oc.nav.beds") }} />
      <Tabs.Screen name="rent" options={ops ? { title: tr("oc.kpi.pending") } : hidden} />
      <Tabs.Screen name="more" options={{ title: tr("app.owner.more") }} />
      <Tabs.Screen name="resident/[stayId]" options={hidden} />
      <Tabs.Screen name="move-in" options={hidden} />
      <Tabs.Screen name="move-out/[stayId]" options={hidden} />
      <Tabs.Screen name="compliance" options={hidden} />
      <Tabs.Screen name="reviews" options={hidden} />
      <Tabs.Screen name="queue" options={hidden} />
    </Tabs>
  );
}

export default function OwnerLayout() {
  const { user, ready } = useSession();
  const { tr } = useLocale();
  if (ready && !user?.grants.some((g) => ["owner", "warden", "staff"].includes(g.role))) {
    return <Redirect href="/account" />;
  }
  // Added an authenticator app (Account): owner screens need its code in this session first.
  if (user?.mfa.required && !user.mfa.satisfied) {
    return (
      <Screen title={tr("app.mode.owner")} back={false}>
        <VerifyAuthenticator />
      </Screen>
    );
  }
  return (
    <OwnerProvider>
      <OwnerTabs />
    </OwnerProvider>
  );
}
