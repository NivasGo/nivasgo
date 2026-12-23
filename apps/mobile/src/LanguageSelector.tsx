import { localeNames, locales } from "@nivasgo/i18n";
import { useState } from "react";
import { Pressable, StyleSheet } from "react-native";
import { Icon } from "@/Icon";
import { useLocale } from "@/locale";
import { Option, Sheet } from "@/Sheet";
import { color, tokens } from "@/theme";
import { Txt } from "@/ui";

/**
 * The one language control, the same everywhere: a globe and the current language in a pill; tapping it opens
 * a sheet with English, తెలుగు and हिन्दी. `onDark` for the dark owner/auth header.
 */
export function LanguageSelector({
  onDark = false,
  compact = false,
}: {
  onDark?: boolean;
  /** No chevron: shares a header row with another control (the Home city pill). */
  compact?: boolean;
}) {
  const { locale, setLocale, tr } = useLocale();
  const [open, setOpen] = useState(false);
  const ink = onDark ? color.surface : color.ink;
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={tr("language.current", { name: localeNames[locale] })}
        onPress={() => setOpen(true)}
        style={[
          st.pill,
          compact && st.pillCompact,
          onDark && { borderColor: color["on-ink-muted"] },
        ]}
        testID="language-selector"
      >
        <Icon name="globe" size={18} tint={ink} />
        <Txt size="small" weight="medium" numberOfLines={1} style={{ color: ink, flexShrink: 1 }}>
          {localeNames[locale]}
        </Txt>
        {!compact && <Icon name="chevron-down" size={16} tint={ink} />}
      </Pressable>
      <Sheet open={open} onClose={() => setOpen(false)} title={tr("language.switch")}>
        {locales.map((l) => (
          <Option
            key={l}
            label={localeNames[l]}
            on={l === locale}
            testID={`language-${l}`}
            onPress={() => {
              setLocale(l);
              setOpen(false);
            }}
          />
        ))}
      </Sheet>
    </>
  );
}

const st = StyleSheet.create({
  pillCompact: { maxWidth: undefined, flexShrink: 0, paddingHorizontal: 8, gap: 4 },
  pill: {
    minHeight: tokens.touchTarget,
    maxWidth: "60%",
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    borderRadius: tokens.radius.chip,
    borderWidth: 1,
    borderColor: color["line-input"],
  },
});
