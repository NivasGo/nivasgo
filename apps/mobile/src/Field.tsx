import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import { makeStyles, useMetrics, color, tokens } from "@/theme";
import { Txt } from "@/ui";

/**
 * The look of a form field and of a search bar segment, in one place (docs/design/README.md "Search bar, chips and
 * fields"): a small muted label above the value, the field height from tokens.control.field (scaled to the
 * screen), radius.field, a thin border (danger on error, ink while focused). A box that opens a sheet passes
 * `onPress` (and `value`); an input passes its TextInput as children.
 */
export function FieldBox({
  label,
  value,
  placeholder,
  children,
  onPress,
  focused = false,
  error = false,
  disabled = false,
  trailing,
  testID,
  accessibilityLabel,
  bare = false,
}: {
  label: string;
  /** What a pressable box shows (the chosen value). */
  value?: string;
  placeholder?: string;
  children?: ReactNode;
  onPress?: () => void;
  focused?: boolean;
  error?: boolean;
  disabled?: boolean;
  /** At the end of the box (a "Show" button, a chevron). */
  trailing?: ReactNode;
  testID?: string;
  accessibilityLabel?: string;
  /** Without its own border and radius (a segment inside a search bar). */
  bare?: boolean;
}) {
  const m = useMetrics();
  const s = useS();
  const body = (
    <View style={s.inner}>
      <View style={s.text}>
        {/* The label and the picked value wrap rather than ending in "…" (largest font: "Who's stayi…"). */}
        <Txt size="label" tone="muted">
          {label}
        </Txt>
        {children ?? (
          <Txt size="value" tone={value ? "ink" : "muted"}>
            {value || placeholder}
          </Txt>
        )}
      </View>
      {trailing}
    </View>
  );
  const style = [
    { minHeight: m.field, paddingHorizontal: m.md, paddingVertical: m.xs },
    !bare && s.box,
    !bare && focused && { borderColor: color.ink, borderWidth: 2 },
    !bare && error && { borderColor: color.danger },
    disabled && { opacity: 0.7 },
    s.center,
  ];
  if (onPress)
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel ?? `${label}: ${value ?? placeholder ?? ""}`}
        onPress={onPress}
        disabled={disabled}
        testID={testID}
        style={style}
      >
        {body}
      </Pressable>
    );
  return (
    <View style={style} testID={testID}>
      {body}
    </View>
  );
}

const useS = makeStyles((m) => ({
  box: {
    borderWidth: 1,
    borderColor: color["line-input"],
    borderRadius: tokens.radius.field,
    backgroundColor: color.surface,
  },
  center: { justifyContent: "center" },
  inner: { flexDirection: "row", alignItems: "center", gap: m.sm },
  text: { flex: 1, minWidth: 0 },
}));
