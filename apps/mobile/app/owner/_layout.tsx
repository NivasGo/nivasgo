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
  // Screens opened from other screens (no tab button). Not `href: null`: expo-router 58 turns that into a hidden
  // route that redirects to the first tab, so router.navigate("/owner/tasks") would land on Today.
  const hidden = { tabBarButton: () => null, tabBarItemStyle: { display: "none" } } as const;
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
        options={ops ? { title: tr("oc.today"), tabBarButtonTestID: "tab-owner-index" } : hidden}
      />
      <Tabs.Screen
        name="requests"
        options={
          ops
            ? { title: tr("app.owner.requests"), tabBarButtonTestID: "tab-owner-requests" }
            : hidden
        }
      />
      <Tabs.Screen
        name="beds"
        options={{ title: tr("oc.nav.beds"), tabBarButtonTestID: "tab-owner-beds" }}
      />
      {/* Tasks (docs/adr/0032 §3): a tab for staff (their own tasks); owners and wardens open it from More. */}
      <Tabs.Screen
        name="tasks"
        options={
          ops ? hidden : { title: tr("oc.nav.tasks"), tabBarButtonTestID: "tab-owner-tasks" }
        }
      />
      <Tabs.Screen
        name="rent"
        options={
          ops ? { title: tr("oc.kpi.pending"), tabBarButtonTestID: "tab-owner-rent" } : hidden
        }
      />
      <Tabs.Screen
        name="more"
        options={{ title: tr("app.owner.more"), tabBarButtonTestID: "tab-owner-more" }}
      />
      <Tabs.Screen name="resident/[stayId]" options={hidden} />
      <Tabs.Screen name="move-in" options={hidden} />
      <Tabs.Screen name="move-out/[stayId]" options={hidden} />
      <Tabs.Screen name="compliance" options={hidden} />
      <Tabs.Screen name="reviews" options={hidden} />
      <Tabs.Screen name="queue" options={hidden} />
      <Tabs.Screen name="account" options={hidden} />
      <Tabs.Screen name="task-new" options={hidden} />
      <Tabs.Screen name="complaints" options={hidden} />
      <Tabs.Screen name="book" options={hidden} />
      <Tabs.Screen name="book-add" options={hidden} />
      <Tabs.Screen name="cash-count" options={hidden} />
      <Tabs.Screen name="bills" options={hidden} />
      <Tabs.Screen name="expense" options={hidden} />
      <Tabs.Screen name="claims" options={hidden} />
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
