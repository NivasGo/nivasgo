import { Pressable, StyleSheet, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import { useMetrics, color, tokens } from "@/theme";
import { Txt } from "@/ui";

/** A small down chevron: only on chips that open a sheet. */
export function Chevron({ tint = color.ink, open = false }: { tint?: string; open?: boolean }) {
  return (
    <Svg
      width={tokens.layout.grid * 1.5}
      height={tokens.layout.grid * 1.5}
      viewBox="0 0 24 24"
      fill="none"
      stroke={tint}
      strokeWidth={2.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      style={open ? { transform: [{ rotate: "180deg" }] } : undefined}
    >
      <Path d="m6 9 6 6 6-6" />
    </Svg>
  );
}

/**
 * The filter chip (docs/design/README.md "Search bar, chips and fields"): a compact pill in regular weight with a
 * thin border; filled ink with a count when something is chosen ("Budget · 1"); a chevron only when it opens a
 * sheet. Its visual height is tokens.control.chip (scaled to the screen); the 44dp touch target comes from hitSlop,
 * not from a bulky pill. "More filters" and "Show map" are `secondary`: pale, no border.
 */
export function FilterChip({
  label,
  count,
  selected,
  chevron = false,
  secondary = false,
  icon,
  onPress,
  accessibilityLabel,
  testID,
  expanded,
  radio = false,
  wrap = false,
}: {
  label: string;
  /** How many choices are set: the chip is filled and reads "Label · 2". */
  count?: number;
  /** Filled even without a count (a toggle that is on, the chosen property type). */
  selected?: boolean;
  /** A chevron: only when the chip opens a sheet. */
  chevron?: boolean;
  secondary?: boolean;
  /** An icon before the label; gets the chip's text colour as `tint`. */
  icon?: (tint: string) => React.ReactNode;
  onPress: () => void;
  accessibilityLabel?: string;
  testID?: string;
  /** For a chip that shows or hides something under it. */
  expanded?: boolean;
  /** One of a group of choices (the property types on the home card). */
  radio?: boolean;
  /** Long labels (a room with its price, a decline reason) wrap onto more lines instead of ending in "…". */
  wrap?: boolean;
}) {
  const m = useMetrics();
  const on = (count ?? 0) > 0 || !!selected;
  const tint = on ? color.surface : color.ink;
  const slop = Math.max(0, (tokens.touchTarget - m.chip) / 2);
  return (
    <Pressable
      accessibilityRole={radio ? "radio" : "button"}
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{
        ...(radio ? { checked: on } : { selected: on }),
        ...(expanded === undefined ? {} : { expanded }),
      }}
      onPress={onPress}
      hitSlop={{
        top: slop,
        bottom: slop,
        left: tokens.layout.grid / 2,
        right: tokens.layout.grid / 2,
      }}
      style={[
        s.chip,
        // At least the chip height, taller only when the text needs it (a wrapped label, a tall script at the
        // largest text size): the text stays centred and nothing is cut.
        { minHeight: m.chip, paddingHorizontal: m.md },
        // A wrapped label: rounded corners the size of the one-line pill's ends, so a second line never runs
        // into a half-circle end. On one line it looks the same as any chip.
        wrap && [s.wrap, { borderRadius: m.chip / 2 }],
        secondary && !on && s.secondary,
        on && s.on,
      ]}
      testID={testID}
    >
      <View style={s.row}>
        {icon?.(on ? color.surface : color["ink-muted"])}
        <Txt
          size="small"
          tone={on ? "onPrimary" : "ink"}
          numberOfLines={wrap ? undefined : 1}
          style={wrap ? s.wrapText : undefined}
        >
          {count ? `${label} · ${count}` : label}
        </Txt>
        {chevron && <Chevron tint={tint} open={expanded} />}
      </View>
    </Pressable>
  );
}

const s = StyleSheet.create({
  chip: {
    borderRadius: tokens.radius.chip,
    borderWidth: 1,
    borderColor: color["line-input"],
    backgroundColor: color.surface,
    justifyContent: "center",
    alignSelf: "flex-start",
  },
  secondary: { borderColor: "transparent", backgroundColor: color["surface-subtle"] },
  on: { backgroundColor: color.ink, borderColor: color.ink },
  row: { flexDirection: "row", alignItems: "center", gap: 6 },
  wrap: { maxWidth: "100%", paddingVertical: 6 },
  wrapText: { flexShrink: 1 },
});
