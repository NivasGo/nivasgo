import { useEffect, useEffectEvent, useState, type ReactNode } from "react";
import {
  Animated,
  KeyboardAvoidingView,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Icon } from "@/Icon";
import { useLocale } from "@/locale";
import { dragDismisses, startsDrag } from "@/sheet-core";
import { color, tokens } from "@/theme";
import { Txt } from "@/ui";

/**
 * A bottom sheet (filters, a filter chip's choices, the listing's cost breakdown): slides up over a scrim, a
 * title and a Close button on top, the body scrolls, an optional footer stays at the bottom. Tapping the
 * scrim, the back button or swiping the handle or header down closes it (the body only scrolls). It rises above
 * the keyboard, so a text field in it (Distance from) and
 * what appears under it stay visible while typing.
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
  const { drag, handlers } = useSwipeDown(open, onClose);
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
        <Animated.View style={[s.sheet, { transform: [{ translateY: drag }] }]}>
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
  // Swipes that asked to close; the effect below answers with the current onClose.
  const [swipes, setSwipes] = useState(0);
  const [responder] = useState(() => {
    const back = () => Animated.spring(drag, { toValue: 0, useNativeDriver: true }).start();
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: (_, g) => startsDrag(g.dx, g.dy),
      onPanResponderMove: (_, g) => drag.setValue(Math.max(0, g.dy)),
      onPanResponderRelease: (_, g) => {
        if (dragDismisses(g.dy, g.vy)) setSwipes((n) => n + 1);
        else back();
      },
      onPanResponderTerminate: back,
    });
  });
  const close = useEffectEvent(onClose);
  const springBackIfOpen = useEffectEvent(() => {
    if (open) Animated.spring(drag, { toValue: 0, useNativeDriver: true }).start();
  });
  useEffect(() => {
    if (!swipes) return;
    close();
    const timer = setTimeout(() => springBackIfOpen(), 100);
    return () => clearTimeout(timer);
  }, [swipes]);
  useEffect(() => {
    if (open) drag.setValue(0);
  }, [open, drag]);
  return { drag, handlers: responder.panHandlers };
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
          {on && <Icon name="check" size={16} tint={color.surface} />}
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
      {on && !check && <Icon name="check" size={22} tint={color["accent-text"]} />}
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
            <Txt
              weight="semibold"
              numberOfLines={1}
              style={{ color: on ? color.surface : color.ink }}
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
            {on && <Icon name="check" size={16} tint={color["accent-text"]} />}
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

const s = StyleSheet.create({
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
    gap: 8,
    paddingLeft: tokens.layout.gutterMobile,
    paddingRight: 8,
    paddingTop: 8,
    borderBottomWidth: 1,
    borderBottomColor: color.line,
    minHeight: 56,
  },
  close: {
    width: tokens.touchTarget,
    height: tokens.touchTarget,
    alignItems: "center",
    justifyContent: "center",
  },
  body: { padding: tokens.layout.gutterMobile, gap: 8 },
  footer: {
    flexDirection: "row",
    // A footer can put its buttons one under the other (full width) at the largest text sizes.
    flexWrap: "wrap",
    gap: 12,
    padding: 12,
    paddingHorizontal: tokens.layout.gutterMobile,
    borderTopWidth: 1,
    borderTopColor: color.line,
  },
  handle: {
    alignSelf: "center",
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: color["line-input"],
    marginTop: 8,
  },
  option: {
    minHeight: 52,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 12,
    borderRadius: tokens.radius.control,
  },
  optionOn: { backgroundColor: color["accent-tint"] },
  box: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: color["line-input"],
    alignItems: "center",
    justifyContent: "center",
  },
  boxOn: { backgroundColor: color["accent-text"], borderColor: color["accent-text"] },
  track: {
    flexDirection: "row",
    padding: 4,
    gap: 4,
    borderRadius: tokens.radius.chip,
    borderWidth: 1,
    borderColor: color["line-input"],
    backgroundColor: color["surface-subtle"],
  },
  segment: {
    flex: 1,
    minHeight: tokens.touchTarget,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: tokens.radius.chip,
    paddingHorizontal: 6,
  },
  segmentOn: { backgroundColor: color.ink },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  rchip: {
    minHeight: tokens.touchTarget,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 14,
    borderRadius: tokens.radius.chip,
    borderWidth: 1,
    borderColor: color["line-input"],
    backgroundColor: color.surface,
  },
  rchipOn: { backgroundColor: color["accent-tint"], borderColor: color["accent-text"] },
});
