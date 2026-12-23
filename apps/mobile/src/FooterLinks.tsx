import type { MessageKey } from "@nivasgo/i18n";
import * as Linking from "expo-linking";
import { Pressable, StyleSheet, View } from "react-native";
import { useLocale } from "@/locale";
import { color, tokens } from "@/theme";
import { Txt } from "@/ui";

const WEB_URL = process.env.EXPO_PUBLIC_WEB_URL ?? "http://localhost:3100";

/** The pages every tenant screen can reach (the web footer's legal and help links). */
export const FOOTER_LINKS: { path: string; label: MessageKey }[] = [
  { path: "/legal/terms", label: "footer.terms" },
  { path: "/legal/privacy", label: "footer.privacy" },
  { path: "/legal/grievance", label: "legal.nav.grievance" },
  { path: "/contact", label: "footer.contact" },
  { path: "/help", label: "header.help" },
];

/**
 * Terms, Privacy, Grievance officer, Contact and Help: a wrapping row of links (44px targets) at the bottom of
 * Home and on Account, log in and sign up. They open the web pages.
 */
export function FooterLinks() {
  const { tr } = useLocale();
  return (
    <View style={st.row} accessibilityRole="menu" testID="footer-links">
      {FOOTER_LINKS.map((l) => (
        <Pressable
          key={l.path}
          accessibilityRole="link"
          onPress={() => void Linking.openURL(`${WEB_URL}${l.path}`)}
          style={st.link}
          testID={`footer-${l.path.split("/").pop()}`}
        >
          <Txt size="small" weight="medium" style={{ color: color["accent-text"] }}>
            {tr(l.label)}
          </Txt>
        </Pressable>
      ))}
    </View>
  );
}

const st = StyleSheet.create({
  row: { flexDirection: "row", flexWrap: "wrap", columnGap: tokens.layout.gutterMobile },
  link: { minHeight: tokens.touchTarget, justifyContent: "center" },
});
