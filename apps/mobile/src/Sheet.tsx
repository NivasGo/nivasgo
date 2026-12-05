import type { ReactNode } from "react";
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useLocale } from "@/locale";
import { color, tokens } from "@/theme";
import { Txt } from "@/ui";

/**
 * A bottom sheet (filters, a filter chip's choices, the listing's cost breakdown): slides up over a scrim, a
 * title and a Close button on top, the body scrolls, an optional footer stays at the bottom. Tapping the
 * scrim or the back button closes it. It rises above the keyboard, so a text field in it (Distance from) and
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
        <SafeAreaView edges={["bottom"]} style={s.sheet} testID={testID}>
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
          <ScrollView contentContainerStyle={s.body} keyboardShouldPersistTaps="handled">
            {children}
          </ScrollView>
          {footer && <View style={s.footer}>{footer}</View>}
        </SafeAreaView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

/** One choice in a sheet: a radio (one of) or a check box (any of), 44px+ tall. */
export function Option({
  label,
  on,
  onPress,
  check = false,
  testID,
}: {
  label: string;
  on: boolean;
  onPress: () => void;
  check?: boolean;
  testID?: string;
}) {
  return (
    <Pressable
      accessibilityRole={check ? "checkbox" : "radio"}
      accessibilityState={{ checked: on }}
      onPress={onPress}
      style={s.option}
      testID={testID}
    >
      <View style={[s.mark, check ? s.box : s.dot, on && s.markOn]}>
        {on && (
          <Txt size="label" tone="onPrimary">
            {check ? "✓" : "•"}
          </Txt>
        )}
      </View>
      <Txt weight={on ? "semibold" : "regular"} style={{ flex: 1 }}>
        {label}
      </Txt>
    </Pressable>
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
  body: { padding: tokens.layout.gutterMobile, gap: 4 },
  footer: {
    flexDirection: "row",
    gap: 12,
    padding: 12,
    paddingHorizontal: tokens.layout.gutterMobile,
    borderTopWidth: 1,
    borderTopColor: color.line,
  },
  option: { minHeight: 48, flexDirection: "row", alignItems: "center", gap: 12 },
  mark: {
    width: 22,
    height: 22,
    borderWidth: 1,
    borderColor: color["line-input"],
    alignItems: "center",
    justifyContent: "center",
  },
  dot: { borderRadius: tokens.radius.chip },
  box: { borderRadius: 4 },
  markOn: { backgroundColor: color.ink, borderColor: color.ink },
});
