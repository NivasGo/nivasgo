import { Text, View } from "react-native";
import { Icon, type IconName } from "@/Icon";
import { useLocale } from "@/locale";
import { TELUGU_MIN } from "@/type-core";
import { color, tokens, TEXT_SCALING, useMetrics, useType } from "@/theme";

/**
 * A bottom-bar tab's icon; the current tab's sits on the brand's coral tint (owner and tenant bars alike). `badge`:
 * a count drawn on the icon (Requests waiting, owner Residents). Our own, not the navigator's tabBarBadge: that one
 * grew with the phone's font size inside a fixed 18pt circle and was cut off at the largest size.
 */
export function tabIcon(name: IconName, badge?: number | null) {
  function TabIcon({ focused }: { focused: boolean }) {
    const m = useMetrics();
    const type = useType();
    return (
      <View
        style={{
          width: m.tx(56),
          height: m.tx(30),
          borderRadius: tokens.radius.chip,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: focused ? color["accent-tint"] : "transparent",
        }}
      >
        <Icon
          name={name}
          size={m.tx(22)}
          tint={focused ? color["accent-text"] : color["ink-muted"]}
        />
        {badge ? (
          <View
            testID="tab-badge"
            style={{
              position: "absolute",
              top: -m.sp(6),
              right: m.sp(2),
              minWidth: m.tx(22),
              height: m.tx(22),
              borderRadius: m.tx(11),
              paddingHorizontal: m.sp(5),
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: color["accent-text"],
            }}
          >
            {/* Digits in the Latin face for every language: its line fits the circle. */}
            <Text
              {...TEXT_SCALING}
              allowFontScaling={false}
              style={[type("en", "semibold", "label"), { color: color.surface }]}
            >
              {badge > 99 ? "99+" : badge}
            </Text>
          </View>
        ) : null}
      </View>
    );
  }
  return TabIcon;
}

/**
 * A bottom-bar tab's name (owner and tenant bars): one line, in full, in every language, from 320dp up. The bar keeps
 * its size at the phone's largest font, as iOS tab bars do (every screen's own text still follows the setting): at
 * 1.3x the owner names were cut to "Mon…", "Resi…", "నివా…". A name still too wide for its fifth of a narrow screen
 * ("Residents", "Bookings" at 320dp) shrinks to fit, never below the 13px minimum (Telugu and Hindi 14px).
 */
export function TabLabel({ focused, children }: { focused: boolean; children: string }) {
  const { locale } = useLocale();
  const type = useType();
  const style = type(locale, focused ? "semibold" : "medium", "label");
  const floor = locale === "en" ? tokens.minFontSize : TELUGU_MIN;
  return (
    <Text
      {...TEXT_SCALING}
      allowFontScaling={false}
      numberOfLines={1}
      adjustsFontSizeToFit
      minimumFontScale={Math.min(1, floor / style.fontSize)}
      style={[
        style,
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
}
