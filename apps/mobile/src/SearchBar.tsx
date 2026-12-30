import { Children, Fragment, type ReactNode } from "react";
import { Pressable, useWindowDimensions, View } from "react-native";
import { FieldBox } from "@/Field";
import { Icon } from "@/Icon";
import { makeStyles, useMetrics, color, tokens } from "@/theme";
import { Txt } from "@/ui";

/** From this window width (dp) the segments sit in one row (a tablet); below, they stack (a phone). */
export const SEARCH_ROW_FROM = 1000;

/**
 * The search bar (docs/design/README.md "Search bar, chips and fields"): ONE rounded container holding the segments
 * (Where · Who's staying · Move-in · Budget), all the same height with thin dividers, and the Search button inside
 * it. Phones: one card of stacked rows in the same style, then a full-width Search button; tablets: one row with
 * the button at its end. Heights, padding and radii come from the tokens and scale with the window. With no
 * `onSearch` it is just the segments (the results page's Where box).
 */
export function SearchBar({
  children,
  onSearch,
  searchLabel,
  testID,
  searchTestID,
}: {
  /** <SearchSegment>s. */
  children: ReactNode;
  onSearch?: () => void;
  searchLabel?: string;
  testID?: string;
  searchTestID?: string;
}) {
  const { width } = useWindowDimensions();
  const m = useMetrics();
  const s = useS();
  const row = width >= SEARCH_ROW_FROM;
  const items = Children.toArray(children);
  const button = onSearch && (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={searchLabel}
      onPress={onSearch}
      testID={searchTestID}
      style={[
        s.button,
        row
          ? { minHeight: m.field - m.xs, borderRadius: tokens.radius.bar, paddingHorizontal: m.lg }
          : { minHeight: m.button, borderRadius: tokens.radius.field, marginTop: m.md },
      ]}
    >
      <Icon name="search" size={m.tx(18)} tint={color.surface} />
      <Txt size="value" weight="semibold" tone="onPrimary">
        {searchLabel}
      </Txt>
    </Pressable>
  );
  return (
    <View
      testID={testID}
      style={[
        s.bar,
        { borderRadius: row ? tokens.radius.bar : tokens.radius.search },
        row ? s.rowBar : { paddingBottom: onSearch ? m.md : 0 },
        row && { padding: m.xs },
      ]}
    >
      <View style={row ? s.segmentsRow : s.segmentsStack}>
        {!row && items.length === 4 ? (
          // Phones: Where, then Who's staying and Move in side by side, then Budget: three rows, not four.
          <>
            {items[0]}
            <View style={s.hDivider} />
            <View style={s.pair}>
              <View style={s.half}>{items[1]}</View>
              <View style={s.vDividerFull} />
              <View style={s.half}>{items[2]}</View>
            </View>
            <View style={s.hDivider} />
            {items[3]}
          </>
        ) : (
          items.map((c, i) => (
            <Fragment key={i}>
              {i > 0 && <View style={row ? s.vDivider : s.hDivider} />}
              <View style={row ? { flex: i === 0 ? 1.4 : 1 } : undefined}>{c}</View>
            </Fragment>
          ))
        )}
      </View>
      {button && (
        <View style={!row ? { paddingHorizontal: m.md } : { marginLeft: m.xs }}>{button}</View>
      )}
    </View>
  );
}

/** One segment: a small muted label above the value; a tap opens its sheet (or, with children, is its input). */
export function SearchSegment({
  label,
  value,
  placeholder,
  onPress,
  children,
  chevron = false,
  testID,
}: {
  label: string;
  value?: string;
  placeholder?: string;
  onPress?: () => void;
  children?: ReactNode;
  /** A small chevron at the end: the segment opens a sheet. */
  chevron?: boolean;
  testID?: string;
}) {
  return (
    <FieldBox
      bare
      label={label}
      value={value}
      placeholder={placeholder}
      onPress={onPress}
      testID={testID}
      trailing={chevron ? <Txt tone="muted">▾</Txt> : undefined}
    >
      {children}
    </FieldBox>
  );
}

const useS = makeStyles((m) => ({
  bar: {
    borderWidth: 1,
    borderColor: color["line-input"],
    backgroundColor: color.surface,
  },
  rowBar: { flexDirection: "row", alignItems: "center" },
  segmentsRow: { flex: 1, flexDirection: "row", alignItems: "stretch" },
  segmentsStack: { flexDirection: "column" },
  pair: { flexDirection: "row", alignItems: "stretch" },
  half: { flex: 1, minWidth: 0 },
  // Dividers are 1dp borders (a hairline never scales).
  vDividerFull: { borderLeftWidth: 1, borderLeftColor: color.line },
  hDivider: { borderTopWidth: 1, borderTopColor: color.line },
  vDivider: { borderLeftWidth: 1, borderLeftColor: color.line, marginVertical: m.sm },
  button: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: m.sm,
    backgroundColor: color.ink,
  },
}));
