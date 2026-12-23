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
  type TextProps,
} from "react-native";
import { useLocale } from "@/locale";
import { color, tokens, type TextRole, TEXT_SCALING, useType } from "@/theme";

type Weight = "regular" | "medium" | "semibold" | "bold";

/** Text in a type role (tokens.type) and the current language's font (Telugu: Hind Guntur, line height 1.6). */
export function Txt({
  children,
  weight = "regular",
  size = "body",
  tone = "ink",
  style,
  numberOfLines,
  adjustsFontSizeToFit,
  minimumFontScale,
  accessibilityRole,
  testID,
  textBreakStrategy,
}: {
  children: ReactNode;
  weight?: Weight;
  size?: TextRole;
  tone?:
    | "ink"
    | "muted"
    | "secondary"
    | "available"
    | "danger"
    | "primary"
    | "onPrimary"
    | "warn"
    | "accent";
  style?: StyleProp<TextStyle>;
  numberOfLines?: number;
  /** With numberOfLines: shrink to fit (never below minimumFontScale; keep 13px or more). */
  adjustsFontSizeToFit?: boolean;
  minimumFontScale?: number;
  accessibilityRole?: "header" | "text" | "alert";
  /** For device tests (Maestro). */
  testID?: string;
  textBreakStrategy?: TextProps["textBreakStrategy"];
}) {
  const { locale } = useLocale();
  const type = useType();
  const tones = {
    ink: color.ink,
    muted: color["ink-muted"],
    secondary: color["ink-muted"],
    available: color.available,
    danger: color.danger,
    primary: color.ink,
    onPrimary: color.surface,
    accent: color["accent-text"],
    warn: color["warn-text"],
  } as const;
  return (
    <Text
      {...TEXT_SCALING}
      numberOfLines={numberOfLines}
      adjustsFontSizeToFit={adjustsFontSizeToFit}
      minimumFontScale={minimumFontScale}
      accessibilityRole={accessibilityRole}
      testID={testID}
      textBreakStrategy={textBreakStrategy}
      style={[type(locale, weight, size), { color: tones[tone] }, style]}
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
  testID,
}: {
  label: string;
  onPress: () => void;
  /** brand: the one key action of an owner screen (coral, white text). */
  kind?: "primary" | "secondary" | "brand";
  disabled?: boolean;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
  /** For device tests (Maestro) where the label alone is ambiguous. */
  testID?: string;
}) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: !!disabled }}
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [
        styles.button,
        kind === "primary" ? styles.primary : kind === "brand" ? styles.brand : styles.secondary,
        (pressed || disabled) && { opacity: 0.7 },
        style,
      ]}
    >
      <Txt
        weight="semibold"
        tone={kind === "secondary" ? "ink" : "onPrimary"}
        style={{ textAlign: "center" }}
      >
        {label}
      </Txt>
    </Pressable>
  );
}

export function Chip({
  label,
  selected,
  onPress,
  testID,
  accessibilityLabel,
}: {
  label: string;
  selected?: boolean;
  onPress: () => void;
  testID?: string;
  /** What a screen reader says when the visible label is short (a bare number). */
  accessibilityLabel?: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ selected: !!selected }}
      onPress={onPress}
      testID={testID}
      style={[styles.chip, selected && styles.chipOn]}
    >
      <Txt
        size="label"
        weight={selected ? "semibold" : "regular"}
        tone={selected ? "onPrimary" : "ink"}
      >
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
        <ActivityIndicator color={color.ink} accessibilityLabel={t(locale, "loading")} />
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
    minHeight: tokens.touchTarget,
    borderRadius: tokens.radius.chip,
    paddingHorizontal: 20,
    alignItems: "center",
    justifyContent: "center",
  },
  primary: { backgroundColor: color.ink },
  brand: { backgroundColor: color["accent-text"] },
  secondary: { borderWidth: 1, borderColor: color["line-input"], backgroundColor: color.surface },
  chip: {
    minHeight: tokens.touchTarget,
    paddingHorizontal: 16,
    borderRadius: tokens.radius.chip,
    borderWidth: 1,
    borderColor: color["line-input"],
    backgroundColor: color.surface,
    justifyContent: "center",
  },
  chipOn: { backgroundColor: color.ink, borderColor: color.ink },
  state: { padding: 24, gap: 12, alignItems: "center" },
  card: {
    backgroundColor: color.surface,
    borderWidth: 1,
    borderColor: color.line,
    borderRadius: tokens.radius.card,
    overflow: "hidden",
  },
  badge: {
    alignSelf: "flex-start",
    backgroundColor: color["surface-subtle"],
    borderRadius: tokens.radius.chip,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
});
