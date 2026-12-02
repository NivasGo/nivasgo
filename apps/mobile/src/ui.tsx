import { t } from "@nivasgo/i18n";
import type { ReactNode } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from "react-native";
import { useLocale } from "@/locale";
import { color, font, tokens } from "@/theme";

type Weight = "regular" | "medium" | "semibold" | "bold";

/** Text in the current language's font (Telugu uses Noto Sans Telugu, line height 1.6). */
export function Txt({
  children,
  weight = "regular",
  size = tokens.fontSize.body.size,
  tone = "ink",
  style,
  numberOfLines,
  accessibilityRole,
}: {
  children: ReactNode;
  weight?: Weight;
  size?: number;
  tone?: "ink" | "muted" | "secondary" | "available" | "danger" | "teal" | "onTeal" | "warn";
  style?: StyleProp<TextStyle>;
  numberOfLines?: number;
  accessibilityRole?: "header" | "text" | "alert";
}) {
  const { locale } = useLocale();
  const tones = {
    ink: color["ink-900"],
    muted: color["ink-600"],
    secondary: color["ink-700"],
    available: color.available,
    danger: color.danger,
    teal: color["teal-700"],
    onTeal: color.ground,
    warn: color["warn-text"],
  } as const;
  return (
    <Text
      numberOfLines={numberOfLines}
      accessibilityRole={accessibilityRole}
      style={[font(locale, weight, Math.max(11, size)), { color: tones[tone] }, style]}
    >
      {children}
    </Text>
  );
}

/** 44px+ touch target button. */
export function Button({
  label,
  onPress,
  kind = "primary",
  disabled,
  accessibilityLabel,
  style,
}: {
  label: string;
  onPress: () => void;
  kind?: "primary" | "secondary";
  disabled?: boolean;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: !!disabled }}
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [
        styles.button,
        kind === "primary" ? styles.primary : styles.secondary,
        (pressed || disabled) && { opacity: 0.7 },
        style,
      ]}
    >
      <Txt weight="semibold" tone={kind === "primary" ? "onTeal" : "ink"}>
        {label}
      </Txt>
    </Pressable>
  );
}

export function Chip({
  label,
  selected,
  onPress,
}: {
  label: string;
  selected?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: !!selected }}
      onPress={onPress}
      style={[styles.chip, selected && styles.chipOn]}
    >
      <Txt size={13} weight={selected ? "semibold" : "regular"} tone={selected ? "teal" : "ink"}>
        {label}
      </Txt>
    </Pressable>
  );
}

/** Loading / error (with retry) / empty states, one look everywhere. */
export function StateView({
  state,
  message,
  onRetry,
}: {
  state: "loading" | "error" | "empty";
  message?: string;
  onRetry?: () => void;
}) {
  const { locale } = useLocale();
  return (
    <View style={styles.state} accessibilityLiveRegion="polite">
      {state === "loading" ? (
        <ActivityIndicator color={color["teal-700"]} accessibilityLabel={t(locale, "loading")} />
      ) : (
        <>
          <Txt
            tone={state === "error" ? "danger" : "secondary"}
            accessibilityRole={state === "error" ? "alert" : "text"}
          >
            {message}
          </Txt>
          {onRetry && <Button label={t(locale, "retry")} onPress={onRetry} kind="secondary" />}
        </>
      )}
    </View>
  );
}

export const styles = StyleSheet.create({
  button: {
    minHeight: 44,
    borderRadius: 8,
    paddingHorizontal: 16,
    alignItems: "center",
    justifyContent: "center",
  },
  primary: { backgroundColor: color["teal-700"] },
  secondary: { borderWidth: 1, borderColor: color["line-input"], backgroundColor: color.ground },
  chip: {
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: color["line-input"],
    backgroundColor: color.ground,
    justifyContent: "center",
  },
  chipOn: { backgroundColor: color["teal-50"], borderColor: color["teal-700"] },
  state: { padding: 24, gap: 12, alignItems: "center" },
  card: {
    backgroundColor: color.ground,
    borderWidth: 1,
    borderColor: color.line,
    borderRadius: 10,
    overflow: "hidden",
  },
  badge: {
    alignSelf: "flex-start",
    backgroundColor: color["teal-50"],
    borderRadius: 4,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
});
