import type { MessageKey } from "@nivasgo/i18n";
import * as Linking from "expo-linking";
import { Pressable, View } from "react-native";
import { useLocale } from "@/locale";
import { color, makeStyles, tokens } from "@/theme";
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
  const st = useSt();
  // Three links, then two: on a phone the five never wrap as four and a lone "Help".
  const rows = [FOOTER_LINKS.slice(0, 3), FOOTER_LINKS.slice(3)];
  return (
    <View accessibilityRole="menu" testID="footer-links">
      {rows.map((row) => (
        <View key={row[0]?.path} style={st.row}>
          {row.map((l) => (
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
      ))}
    </View>
  );
}

const useSt = makeStyles((m) => ({
  row: { flexDirection: "row", flexWrap: "wrap", columnGap: m.gutter },
  link: { minHeight: tokens.touchTarget, justifyContent: "center" },
}));
