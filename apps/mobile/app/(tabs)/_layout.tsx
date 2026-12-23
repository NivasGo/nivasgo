import { Tabs } from "expo-router";
import { Text } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useLocale } from "@/locale";
import { tabIcon } from "@/TabIcon";
import { InTabs } from "@/in-tabs";
import { TenantHeader } from "@/TenantHeader";
import { color, tokens, TEXT_SCALING, useType } from "@/theme";

/**
 * Tenant mode: Home · Search · Bookings · Shortlist · Account, icon over name like the owner bar (current tab on a coral-tint pill). The tab test ids
 * are for the device tests (apps/mobile/.maestro). The NivasGo header is the navigator's header (fixed), and log in and
 * sign up live in this group as hidden tabs, so the bar and header show on them too and Home is always one tap away.
 */
/**
 * Screens that have no tab of their own. `href: null` (hidden: true) makes this navigator redirect to the first tab
 * when they are opened, so they stay real, focusable tabs whose button is removed from the bar instead.
 */
const NO_TAB = { tabBarButton: () => null, tabBarItemStyle: { display: "none" as const } };

export default function TabsLayout() {
  const { locale, tr } = useLocale();
  const { bottom } = useSafeAreaInsets();
  const type = useType();
  const labelStyle = { ...type(locale, "medium", "label"), lineHeight: undefined };
  // Every name stays on one line, in Telugu too (Srini, 2026-12-10): the names are short enough at 360dp,
  // checked on the emulator (docs/qa/2026-12-10-followups/C-tabbar/).
  const label = ({ focused, children }: { focused: boolean; children: string }) => (
    <Text
      {...TEXT_SCALING}
      numberOfLines={1}
      // At the largest font a long Telugu name shrinks to fit its fifth of the width instead of ending in "…".
      adjustsFontSizeToFit
      minimumFontScale={0.7}
      style={[
        type(locale, focused ? "semibold" : "medium", "label"),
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
    <InTabs.Provider value>
      <Tabs
        screenOptions={{
          headerShown: true,
          header: () => <TenantHeader />,
          tabBarActiveTintColor: color.ink,
          tabBarInactiveTintColor: color["ink-muted"],
          tabBarLabelStyle: labelStyle,
          // Five one-word labels share the width: at the phone's largest font they were cut to "Hom…", "Sear…"
          // (ci-largefont screenshots, 2026-12-04). The tab bar keeps its size, as iOS tab bars do; every
          // screen's own text still follows the font setting.
          tabBarAllowFontScaling: false,
          tabBarStyle: {
            // Icon, label and breathing room, from the touch target and the label's own line height.
            height:
              tokens.touchTarget +
              type(locale, "medium", "label").lineHeight +
              tokens.layout.grid +
              bottom,
            paddingBottom: bottom,
            borderTopColor: color.line,
            paddingTop: tokens.layout.grid / 2,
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
        {/* Log in and sign up keep the bar and header; no tab of their own. the Account tab is where they start. */}
        <Tabs.Screen name="login" options={{ ...NO_TAB, title: tr("nav.account") }} />
        <Tabs.Screen name="signup" options={{ ...NO_TAB, title: tr("signup") }} />
        <Tabs.Screen name="forgot-password" options={{ ...NO_TAB, title: tr("password.reset") }} />
        <Tabs.Screen name="reset-password" options={{ ...NO_TAB, title: tr("password.reset") }} />
        {/* Every other tenant screen keeps the tab bar too (hidden from it): you can always get Home. */}
        {[
          "listing/[slug]",
          "request/[slug]",
          "account/complaints",
          "account/notifications",
          "account/privacy",
          "account/reviews",
          "payment/choose",
          "payment/[reference]",
          "payment/upi/[ref]",
          "report/[bookingId]",
        ].map((name) => (
          <Tabs.Screen key={name} name={name} options={NO_TAB} />
        ))}
      </Tabs>
    </InTabs.Provider>
  );
}
