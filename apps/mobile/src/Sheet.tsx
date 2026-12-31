import { useEffect, useEffectEvent, useState, type ReactNode } from "react";
import {
  Animated,
  KeyboardAvoidingView,
  type LayoutChangeEvent,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Icon } from "@/Icon";
import { useLocale } from "@/locale";
import { dragDismisses, startsDrag } from "@/sheet-core";
import { color, makeStyles, tokens, useMetrics } from "@/theme";
import { Txt } from "@/ui";

/**
 * A bottom sheet (filters, a filter chip's choices, the listing's cost breakdown): slides up over a scrim, a
 * title and a Close button on top, the body scrolls, an optional footer stays at the bottom. Tapping the
 * scrim, the back button or swiping the handle or header down closes it (the body only scrolls). It rises above
 * the keyboard, so a text field in it (Distance from) and what appears under it stay visible while typing.
 */
export function Sheet({
  open,
  onClose,
  title,
  children,
  footer,
  testID,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  footer?: ReactNode;
  testID?: string;
}) {
  const { tr } = useLocale();
  const { drag, handlers, onLayout } = useSwipeDown(open, onClose);
  const s = useS();
  return (
    <Modal
      visible={open}
      transparent
      animationType="slide"
      onRequestClose={onClose}
      statusBarTranslucent
    >
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : "height"} style={s.wrap}>
        <Pressable
          style={s.scrim}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel={tr("sheet.close")}
        />
        <Animated.View style={[s.sheet, { transform: [{ translateY: drag }] }]} onLayout={onLayout}>
          <SafeAreaView edges={["bottom"]} style={s.inner} testID={testID}>
            <View {...handlers} collapsable={false} testID="sheet-drag">
              <View style={s.handle} />
              <View style={s.head}>
                <Txt size="h3" accessibilityRole="header" style={{ flex: 1 }}>
                  {title}
                </Txt>
                <Pressable
                  onPress={onClose}
                  accessibilityRole="button"
                  accessibilityLabel={tr("sheet.close")}
                  style={s.close}
                  testID="sheet-close"
                >
                  <Txt weight="semibold">✕</Txt>
                </Pressable>
              </View>
            </View>
            <ScrollView contentContainerStyle={s.body} keyboardShouldPersistTaps="handled">
              {children}
            </ScrollView>
            {footer && <View style={s.footer}>{footer}</View>}
          </SafeAreaView>
        </Animated.View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

/**
 * Swiping the handle or header down closes the sheet, the same as ✕ and back: past a distance or with a fling.
 * A shorter drag, or a sheet that stays open after onClose, springs back.
 */
function useSwipeDown(open: boolean, onClose: () => void) {
  const [drag] = useState(() => new Animated.Value(0));
  const [height, setHeight] = useState(0);
  // Where the finger was lifted; the effect below answers with the current height and onClose.
  const [lifted, setLifted] = useState<{ dy: number; vy: number } | null>(null);
  const [responder] = useState(() => {
    const back = () => Animated.spring(drag, { toValue: 0, useNativeDriver: true }).start();
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: (_, g) => startsDrag(g.dx, g.dy),
      onPanResponderMove: (_, g) => drag.setValue(Math.max(0, g.dy)),
      onPanResponderRelease: (_, g) => setLifted({ dy: g.dy, vy: g.vy }),
      onPanResponderTerminate: back,
    });
  });
  const springBack = useEffectEvent(() => {
    if (open) Animated.spring(drag, { toValue: 0, useNativeDriver: true }).start();
  });
  const release = useEffectEvent(({ dy, vy }: { dy: number; vy: number }) => {
    if (!dragDismisses(dy, vy, height)) {
      springBack();
      return undefined;
    }
    onClose();
    return setTimeout(() => springBack(), 100);
  });
  useEffect(() => {
    if (!lifted) return;
    const timer = release(lifted);
    return () => clearTimeout(timer);
  }, [lifted]);
  useEffect(() => {
    if (open) drag.setValue(0);
  }, [open, drag]);
  const onLayout = (e: LayoutChangeEvent) => setHeight(e.nativeEvent.layout.height);
  return { drag, handlers: responder.panHandlers, onLayout };
}

/**
 * One choice in a sheet, the same as the web's menus: a rounded row 52dp tall; the chosen row gets the brand
 * tint, semibold text and a check mark at the right edge (no radio dot, no OS blue). `check` (any of) is the
 * same row with an empty check box at the left that fills when on. `disabled` greys the row (a city that is
 * coming soon) and `note` adds a small tag at the right.
 */
export function Option({
  label,
  on,
  onPress,
  check = false,
  disabled = false,
  note,
  testID,
}: {
  label: string;
  on: boolean;
  onPress: () => void;
  check?: boolean;
  disabled?: boolean;
  note?: string;
  testID?: string;
}) {
  const s = useS();
  const m = useMetrics();
  return (
    <Pressable
      accessibilityRole={check ? "checkbox" : "radio"}
      accessibilityState={{ checked: on, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[s.option, on && s.optionOn, disabled && { opacity: 0.55 }]}
      testID={testID}
    >
      {check && (
        <View style={[s.box, on && s.boxOn]}>
          {on && <Icon name="check" size={m.tx(16)} tint={color.surface} />}
        </View>
      )}
      <Txt
        weight={on ? "semibold" : "regular"}
        style={{ flex: 1, ...(on && { color: color["accent-text"] }) }}
      >
        {label}
      </Txt>
      {note && (
        <Txt size="label" tone="muted">
          {note}
        </Txt>
      )}
      {on && !check && <Icon name="check" size={m.tx(22)} tint={color["accent-text"]} />}
    </Pressable>
  );
}

/**
 * A few choices as one rounded track (Who's staying: Anyone / Women / Men): the chosen segment is filled ink with
 * white text. Each segment is a 44dp radio.
 */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  testIDPrefix,
}: {
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  testIDPrefix?: string;
}) {
  const s = useS();
  return (
    <View style={s.track} accessibilityRole="radiogroup">
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable
            key={o.value}
            accessibilityRole="radio"
            accessibilityState={{ checked: on }}
            onPress={() => onChange(o.value)}
            style={[s.segment, on && s.segmentOn]}
            testID={testIDPrefix ? `${testIDPrefix}-${o.value || "any"}` : undefined}
          >
            {/* Wraps rather than ending in "…": a choice is always shown in full. */}
            <Txt
              weight="semibold"
              style={{ color: on ? color.surface : color.ink, textAlign: "center" }}
            >
              {o.label}
            </Txt>
          </Pressable>
        );
      })}
    </View>
  );
}

/** Choices as wrapping chips (budget ranges): the chosen chip takes the brand tint and a check. */
export function RangeChips({
  options,
  selected,
  onChange,
  testIDPrefix,
}: {
  options: readonly { label: string }[];
  /** Index of the chosen chip, or -1 / undefined for none. */
  selected: number | undefined;
  onChange: (i: number) => void;
  testIDPrefix?: string;
}) {
  const s = useS();
  const m = useMetrics();
  return (
    <View style={s.chips} accessibilityRole="radiogroup">
      {options.map((o, i) => {
        const on = i === selected;
        return (
          <Pressable
            key={i}
            accessibilityRole="radio"
            accessibilityState={{ checked: on }}
            onPress={() => onChange(i)}
            style={[s.rchip, on && s.rchipOn]}
            testID={testIDPrefix ? `${testIDPrefix}-${i}` : undefined}
          >
            {on && <Icon name="check" size={m.tx(16)} tint={color["accent-text"]} />}
            <Txt
              weight={on ? "semibold" : "regular"}
              style={on ? { color: color["accent-text"] } : undefined}
            >
              {o.label}
            </Txt>
          </Pressable>
        );
      })}
    </View>
  );
}

const useS = makeStyles((m) => ({
  wrap: { flex: 1, justifyContent: "flex-end" },
  scrim: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: color.scrim,
  },
  sheet: {
    maxHeight: "88%",
    backgroundColor: color.surface,
    borderTopLeftRadius: tokens.radius.panel,
    borderTopRightRadius: tokens.radius.panel,
  },
  inner: { flexShrink: 1 },
  head: {
    flexDirection: "row",
    alignItems: "center",
    gap: m.sm,
    paddingLeft: m.gutter,
    paddingRight: m.sm,
    paddingTop: m.sm,
    borderBottomWidth: 1,
    borderBottomColor: color.line,
    minHeight: m.tx(56),
  },
  close: {
    width: tokens.touchTarget,
    height: tokens.touchTarget,
    alignItems: "center",
    justifyContent: "center",
  },
  body: { padding: m.gutter, gap: m.sm },
  footer: {
    flexDirection: "row",
    // A footer can put its buttons one under the other (full width) at the largest text sizes.
    flexWrap: "wrap",
    gap: m.md,
    padding: m.md,
    paddingHorizontal: m.gutter,
    borderTopWidth: 1,
    borderTopColor: color.line,
  },
  handle: {
    alignSelf: "center",
    width: m.tx(40),
    height: m.tx(4),
    borderRadius: 2,
    backgroundColor: color["line-input"],
    marginTop: m.sm,
  },
  option: {
    minHeight: m.field,
    flexDirection: "row",
    alignItems: "center",
    gap: m.md,
    paddingHorizontal: m.md,
    borderRadius: tokens.radius.control,
  },
  optionOn: { backgroundColor: color["accent-tint"] },
  box: {
    width: m.tx(22),
    height: m.tx(22),
    borderRadius: 6,
    borderWidth: 1,
    borderColor: color["line-input"],
    alignItems: "center",
    justifyContent: "center",
  },
  boxOn: { backgroundColor: color["accent-text"], borderColor: color["accent-text"] },
  track: {
    flexDirection: "row",
    flexWrap: "wrap",
    padding: m.xs,
    gap: m.xs,
    borderRadius: tokens.radius.chip,
    borderWidth: 1,
    borderColor: color["line-input"],
    backgroundColor: color["surface-subtle"],
  },
  // Each choice is at least as wide as its word and the track wraps to a second row when they don't fit, so a word
  // never breaks (Telugu "పురుషులు" at the largest font, v8 on phones).
  segment: {
    flexGrow: 1,
    flexShrink: 0,
    flexBasis: "auto",
    minHeight: tokens.touchTarget,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: tokens.radius.chip,
    paddingHorizontal: m.sp(6),
  },
  segmentOn: { backgroundColor: color.ink },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: m.sm },
  rchip: {
    minHeight: tokens.touchTarget,
    flexDirection: "row",
    alignItems: "center",
    gap: m.sp(6),
    paddingHorizontal: m.sp(14),
    borderRadius: tokens.radius.chip,
    borderWidth: 1,
    borderColor: color["line-input"],
    backgroundColor: color.surface,
  },
  rchipOn: { backgroundColor: color["accent-tint"], borderColor: color["accent-text"] },
}));
