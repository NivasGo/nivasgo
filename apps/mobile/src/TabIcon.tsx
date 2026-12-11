import { View } from "react-native";
import { Icon, type IconName } from "@/Icon";
import { color, tokens } from "@/theme";

/** A bottom-bar tab's icon; the current tab's sits on the brand's coral tint (owner and tenant bars alike). */
export function tabIcon(name: IconName) {
  function TabIcon({ focused }: { focused: boolean }) {
    return (
      <View
        style={{
          width: 56,
          height: 30,
          borderRadius: tokens.radius.chip,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: focused ? color["accent-tint"] : "transparent",
        }}
      >
        <Icon name={name} size={22} tint={focused ? color["accent-text"] : color["ink-muted"]} />
      </View>
    );
  }
  return TabIcon;
}
