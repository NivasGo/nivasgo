import { Redirect, Tabs, useGlobalSearchParams, usePathname } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { VerifyAuthenticator } from "@/Authenticator";
import { loginHrefFor } from "@/links";
import { useLocale } from "@/locale";
import { OwnerProvider, canSeeResidents, useOwner } from "@/owner";
import { Screen } from "@/screen";
import { useSession } from "@/session";
import { TabLabel, tabIcon } from "@/TabIcon";
import { ToastProvider } from "@/Toast";
import { color, useMetrics, useType } from "@/theme";

/**
 * Owner mode (Srini, 2026-12-07; docs/design/README.md "Owner console navigation"): Today · Money · Residents ·
 * Tasks · More. Staff get Bed map · Tasks · More (first names only, no personal data, no money). Other owner screens
 * open from these and keep the tab bar.
 */
function OwnerTabs() {
  const { locale, tr } = useLocale();
  const { role, waiting } = useOwner();
  const { bottom } = useSafeAreaInsets();
  const type = useType();
  const m = useMetrics();
  const ops = canSeeResidents(role);
  // Screens opened from other screens (no tab button). Not `href: null`: expo-router 58 turns that into a hidden
  // route that redirects to the first tab, so router.navigate("/owner/tasks") would land on Today.
  const hidden = { tabBarButton: () => null, tabBarItemStyle: { display: "none" } } as const;
  return (
    <Tabs
      // Android back retraces the screens opened (a resident → Residents, Payment settings → Payments); the
      // default went to Today from every screen.
      backBehavior="history"
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: color.ink,
        tabBarInactiveTintColor: color["ink-muted"],
        tabBarLabelStyle: { ...type(locale, "medium", "label"), lineHeight: undefined },
        // Every name in full at the phone's largest font, down to 320dp (TabLabel); the bar keeps its size.
        tabBarLabel: TabLabel,
        tabBarAllowFontScaling: false,
        // Tall enough for Telugu marks below the line, above the phone's gesture bar (moto g31, 2026-12-10: the
        // bar ran through "నివాసులు" and cut the bottom of డబ్బు). Same as the tenant bar.
        tabBarStyle: {
          height: m.tx(70) + bottom,
          paddingBottom: bottom,
          borderTopColor: color.line,
          paddingTop: m.sp(6),
        },
        tabBarItemStyle: { justifyContent: "center", gap: m.sp(2) },
      }}
    >
      <Tabs.Screen
        name="index"
        options={
          ops
            ? {
                title: tr("oc.today"),
                tabBarButtonTestID: "tab-owner-index",
                tabBarIcon: tabIcon("home"),
              }
            : hidden
        }
      />
      <Tabs.Screen
        name="money"
        options={
          ops
            ? {
                title: tr("oc.nav.money"),
                tabBarButtonTestID: "tab-owner-money",
                tabBarIcon: tabIcon("rupee"),
              }
            : hidden
        }
      />
      <Tabs.Screen
        name="residents"
        options={
          ops
            ? {
                title: tr("oc.tab.residents"),
                tabBarButtonTestID: "tab-owner-residents",
                // Requests waiting for an answer (Requests is the first row inside Residents), on the icon.
                tabBarIcon: tabIcon("users", waiting),
                tabBarAccessibilityLabel: waiting
                  ? `${tr("oc.tab.residents")}, ${waiting}`
                  : undefined,
              }
            : hidden
        }
      />
      {/* Staff: the bed map is their first tab; owners and wardens open it from Residents. */}
      <Tabs.Screen
        name="beds"
        options={
          ops
            ? hidden
            : {
                title: tr("oc.nav.beds"),
                tabBarButtonTestID: "tab-owner-beds",
                tabBarIcon: tabIcon("pg"),
              }
        }
      />
      {/* Tasks (docs/adr/0032 §3): everyone; staff see their own tasks. */}
      <Tabs.Screen
        name="tasks"
        options={{
          title: tr("oc.nav.tasks"),
          tabBarButtonTestID: "tab-owner-tasks",
          tabBarIcon: tabIcon("list"),
        }}
      />
      <Tabs.Screen
        name="more"
        options={{
          title: tr("app.owner.more"),
          tabBarButtonTestID: "tab-owner-more",
          tabBarIcon: tabIcon("menu"),
        }}
      />
      <Tabs.Screen name="requests" options={hidden} />
      <Tabs.Screen name="rent" options={hidden} />
      <Tabs.Screen name="upi" options={hidden} />
      <Tabs.Screen name="payment-settings" options={hidden} />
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
      <Tabs.Screen name="meter-readings" options={hidden} />
      <Tabs.Screen name="expense" options={hidden} />
      <Tabs.Screen name="claims" options={hidden} />
      <Tabs.Screen name="link" options={hidden} />
      <Tabs.Screen name="photos" options={hidden} />
      <Tabs.Screen name="check-crops" options={hidden} />
      {/* The photo editor is full screen with its own tabs (Crop · Adjust · Tag): no tab bar. */}
      <Tabs.Screen name="photo-editor" options={{ ...hidden, tabBarStyle: { display: "none" } }} />
    </Tabs>
  );
}

export default function OwnerLayout() {
  const { user, ready } = useSession();
  const { tr } = useLocale();
  const path = usePathname();
  const query = useGlobalSearchParams<{ booking?: string; reply?: string; code?: string }>();
  // Logged out (a link from a message or a push): log in, then come back to this screen with its sheet open.
  if (ready && !user) {
    return (
      <Redirect
        href={
          loginHrefFor(path, {
            booking: query.booking,
            reply: query.reply,
            code: query.code,
          }) as never
        }
      />
    );
  }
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
      <ToastProvider>
        <OwnerTabs />
      </ToastProvider>
    </OwnerProvider>
  );
}
