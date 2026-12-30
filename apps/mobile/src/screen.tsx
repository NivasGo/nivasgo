import { router } from "expo-router";
import {
  createContext,
  useCallback,
  useContext,
  useRef,
  type ComponentRef,
  type ReactNode,
} from "react";
import {
  Pressable,
  RefreshControl,
  ScrollView,
  TextInput,
  View,
  type KeyboardTypeOptions,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { IconTile, type IconName } from "@/Icon";
import { useScreenEdges } from "@/in-tabs";
import { Logo } from "@/Logo";
import { useLocale } from "@/locale";
import { useOffline } from "@/offline";
import { color, makeStyles, tokens, TEXT_SCALING, useMetrics, useType } from "@/theme";
import { Txt } from "@/ui";

type ViewRef = ComponentRef<typeof View>;
type Reveal = (view: ViewRef | null) => void;
const RevealContext = createContext<Reveal>(() => {});

/**
 * Scrolls the screen so `view` is fully in sight: a message that appears below the fold (at the largest font,
 * "No UPI app opened" landed under the screen's bottom edge after Open UPI app). Does nothing if it already shows.
 */
export const useReveal = () => useContext(RevealContext);

function useScroller(margin: number) {
  const ref = useRef<ComponentRef<typeof ScrollView>>(null);
  const viewport = useRef(0);
  const offset = useRef(0);
  const reveal = useCallback<Reveal>(
    (view) => {
      const scroll = ref.current;
      const inner = scroll?.getInnerViewRef();
      if (!view || !scroll || !inner) return;
      view.measureLayout(
        inner as never,
        (_x: number, y: number, _w: number, h: number) => {
          const top = y - margin;
          const bottom = y + h + margin;
          if (bottom > offset.current + viewport.current || top < offset.current)
            scroll.scrollTo({
              y: Math.max(0, Math.min(top, bottom - viewport.current)),
              animated: true,
            });
        },
        () => {},
      );
    },
    [margin],
  );
  const props = {
    ref,
    onLayout: (e: LayoutChangeEvent) => {
      viewport.current = e.nativeEvent.layout.height;
    },
    onScroll: (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      offset.current = e.nativeEvent.contentOffset.y;
    },
    scrollEventThrottle: 32,
  };
  return { reveal, props };
}

/**
 * A screen: safe area, a 56px top bar (back + title), scrolling content with pull-to-refresh. `brand` (the owner
 * tabs; Srini, owner experience pass 2026-12-07, item 5): the bar carries the NivasGo logo and `right` (the
 * property line), and the title becomes the page's heading at the top of the content.
 */
export function Screen({
  title,
  back = true,
  children,
  onRefresh,
  refreshing = false,
  right,
  brand = false,
}: {
  title: string;
  back?: boolean;
  children: ReactNode;
  onRefresh?: () => void;
  refreshing?: boolean;
  right?: ReactNode;
  brand?: boolean;
}) {
  const { tr } = useLocale();
  const s = useScreenStyles();
  const m = useMetrics();
  const edges = useScreenEdges(["top", "left", "right"]);
  const { reveal, props: scroller } = useScroller(m.lg);
  if (brand)
    return (
      <SafeAreaView style={s.screen} edges={edges}>
        <View style={[s.bar, s.brandBar]}>
          <Logo height={m.tx(22)} />
          <View style={{ flex: 1, alignItems: "flex-end", minWidth: 0 }}>{right}</View>
        </View>
        <ScrollView
          {...scroller}
          contentContainerStyle={s.body}
          keyboardShouldPersistTaps="handled"
          automaticallyAdjustKeyboardInsets
          refreshControl={
            onRefresh ? <RefreshControl refreshing={refreshing} onRefresh={onRefresh} /> : undefined
          }
        >
          <Txt weight="bold" size="h2" accessibilityRole="header">
            {title}
          </Txt>
          <RevealContext.Provider value={reveal}>{children}</RevealContext.Provider>
        </ScrollView>
      </SafeAreaView>
    );
  return (
    <SafeAreaView style={s.screen} edges={edges}>
      <View style={s.bar}>
        {back && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={tr("app.back")}
            testID="screen-back"
            onPress={() => (router.canGoBack() ? router.back() : router.navigate("/"))}
            style={s.back}
          >
            <Txt size="h3">‹</Txt>
          </Pressable>
        )}
        <Txt weight="bold" size="h3" accessibilityRole="header" style={s.title}>
          {title}
        </Txt>
        {/* At most half the bar, so the title wraps between words (320 wide, largest text); a property name here
            may end in "…" (its switcher shows it in full). */}
        {right ? <View style={s.barRight}>{right}</View> : null}
      </View>
      <ScrollView
        {...scroller}
        contentContainerStyle={s.body}
        keyboardShouldPersistTaps="handled"
        // iOS: room for the keyboard, so fields and buttons below it can be scrolled into view.
        automaticallyAdjustKeyboardInsets
        refreshControl={
          onRefresh ? <RefreshControl refreshing={refreshing} onRefresh={onRefresh} /> : undefined
        }
      >
        <RevealContext.Provider value={reveal}>{children}</RevealContext.Provider>
      </ScrollView>
    </SafeAreaView>
  );
}

/** A tappable row in a menu (44px+); `icon` puts a brand-tinted icon tile before the label. */
export function Row({
  label,
  detail,
  onPress,
  testID,
  icon,
}: {
  label: string;
  detail?: string;
  onPress: () => void;
  testID?: string;
  icon?: IconName;
}) {
  const s = useScreenStyles();
  const m = useMetrics();
  return (
    <Pressable
      accessibilityRole="button"
      testID={testID}
      onPress={onPress}
      style={({ pressed }) => [s.row, pressed && { backgroundColor: color["surface-subtle"] }]}
    >
      {icon ? <IconTile name={icon} size={m.tx(36)} /> : null}
      <View style={{ flex: 1 }}>
        <Txt weight="semibold">{label}</Txt>
        {detail ? (
          <Txt size="small" tone="muted">
            {detail}
          </Txt>
        ) : null}
      </View>
      <Txt tone="muted">›</Txt>
    </Pressable>
  );
}

/** A labelled text input (label above, 44px tall). */
export function Field({
  label,
  value,
  onChange,
  keyboardType,
  help,
  maxLength,
  multiline,
  placeholder,
  testID,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  keyboardType?: KeyboardTypeOptions;
  help?: string;
  maxLength?: number;
  multiline?: boolean;
  placeholder?: string;
  /** For device tests (Maestro). */
  testID?: string;
}) {
  const { locale } = useLocale();
  const s = useScreenStyles();
  const m = useMetrics();
  const type = useType();
  return (
    <View style={{ gap: m.xs }}>
      <Txt size="small" weight="medium" tone="secondary">
        {label}
      </Txt>
      <TextInput
        {...TEXT_SCALING}
        testID={testID}
        accessibilityLabel={label}
        value={value}
        onChangeText={onChange}
        keyboardType={keyboardType}
        maxLength={maxLength}
        multiline={multiline}
        placeholder={placeholder}
        placeholderTextColor={color["ink-muted"]}
        style={[
          s.input,
          type(locale, "regular"),
          multiline && { minHeight: m.tx(88), textAlignVertical: "top" },
        ]}
      />
      {help ? (
        <Txt size="small" tone="muted">
          {help}
        </Txt>
      ) : null}
    </View>
  );
}

/** A coloured note: info (teal), warn, or danger (alert for screen readers). */
export function Note({
  tone = "info",
  children,
  reveal = false,
}: {
  tone?: "info" | "warn" | "danger";
  children: string;
  /** Scroll it into sight when it appears (a message answering a tap further up). */
  reveal?: boolean;
}) {
  const s = useScreenStyles();
  const ref = useRef<ViewRef>(null);
  const scrollTo = useReveal();
  const bg = { info: color["surface-subtle"], warn: color["warn-bg"], danger: color["warn-bg"] }[
    tone
  ];
  return (
    <View
      ref={ref}
      style={[s.note, { backgroundColor: bg }]}
      accessibilityLiveRegion="polite"
      onLayout={reveal ? () => scrollTo(ref.current) : undefined}
    >
      <Txt
        size="small"
        tone={tone === "danger" ? "danger" : tone === "warn" ? "warn" : "primary"}
        accessibilityRole={tone === "danger" ? "alert" : "text"}
      >
        {children}
      </Txt>
    </View>
  );
}

/** Owner screens: "Offline: n actions waiting" / "n not sent" with a link to the queue. */
export function QueueBanner() {
  const { tr } = useLocale();
  const { items, online } = useOffline();
  const s = useScreenStyles();
  const waiting = items.filter((x) => x.state === "waiting").length;
  const failed = items.filter((x) => x.state === "failed").length;
  if (online && !waiting && !failed) return null;
  const text = failed
    ? tr("app.queue.failedBanner", { n: failed })
    : waiting
      ? tr("app.queue.waitingBanner", { n: waiting })
      : tr("app.offline");
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => router.push("/owner/queue")}
      style={[s.note, { backgroundColor: color["warn-bg"] }]}
    >
      <Txt size="label" tone="warn" weight="semibold">
        {text}
      </Txt>
    </Pressable>
  );
}

/** The shared screen styles (bar, rows, cards, panels), sized for the window width. */
export const useScreenStyles = makeStyles((m) => ({
  screen: { flex: 1, backgroundColor: color.surface },
  bar: {
    minHeight: m.tx(56),
    // Room above and below, so a title that wraps (largest text) grows the bar instead of touching the status bar.
    paddingVertical: m.sp(6),
    paddingHorizontal: m.sm,
    flexDirection: "row",
    alignItems: "center",
    gap: m.xs,
    borderBottomWidth: 1,
    borderBottomColor: color.line,
  },
  back: {
    minWidth: tokens.touchTarget,
    minHeight: tokens.touchTarget,
    alignItems: "center",
    justifyContent: "center",
  },
  title: { flex: 1, paddingHorizontal: m.sm },
  barRight: { flexShrink: 1, maxWidth: "50%", alignItems: "flex-end" },
  brandBar: { paddingHorizontal: m.edge, gap: m.md },
  body: { paddingHorizontal: m.edge, paddingTop: m.lg, gap: m.md, paddingBottom: m.sp(40) },
  row: {
    minHeight: m.tx(56),
    flexDirection: "row",
    alignItems: "center",
    gap: m.sm,
    paddingHorizontal: m.md,
    paddingVertical: m.sm,
    borderBottomWidth: 1,
    borderBottomColor: color.line,
  },
  input: {
    minHeight: tokens.touchTarget,
    paddingHorizontal: m.md,
    borderWidth: 1,
    borderColor: color["line-input"],
    borderRadius: tokens.radius.control,
    color: color.ink,
  },
  note: { borderRadius: tokens.radius.control, padding: m.md },
  card: {
    backgroundColor: color.surface,
    borderWidth: 1,
    borderColor: color.line,
    borderRadius: tokens.radius.control,
    padding: m.md,
    gap: m.sm,
  },
  rowWrap: { flexDirection: "row", flexWrap: "wrap", gap: m.sm },
  /** Owner screens: a soft panel without a border (the web console's panels). Rows inside keep their dividers. */
  panel: {
    backgroundColor: color["surface-subtle"],
    borderRadius: tokens.radius.panel,
    paddingHorizontal: m.lg,
    paddingVertical: m.sp(14),
    gap: m.sm,
  },
  /** A panel holding only menu rows. */
  panelList: {
    backgroundColor: color["surface-subtle"],
    borderRadius: tokens.radius.panel,
    paddingHorizontal: m.xs,
    paddingVertical: m.xs,
  },
}));
