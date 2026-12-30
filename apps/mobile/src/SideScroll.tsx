import { useState, type ReactNode } from "react";
import {
  ScrollView,
  View,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import { fadeEdges } from "@/layout-core";
import { color, useMetrics } from "@/theme";

/** Width of the fade hint at a row's edge: four grid steps (32dp at 360dp). */
const FADE = 32;

/**
 * A row that scrolls sideways when it doesn't fit (chips, filters): nothing is wrapped away or cut off, and a fade
 * at the edge that has more content past it says "swipe". `bg` is the colour behind the row (the fade ends in it).
 */
export function SideScroll({
  children,
  bg = color.surface,
  gap,
  contentStyle,
  testID,
  accessibilityLabel,
}: {
  children: ReactNode;
  bg?: string;
  gap?: number;
  contentStyle?: StyleProp<ViewStyle>;
  testID?: string;
  accessibilityLabel?: string;
}) {
  const m = useMetrics();
  const [x, setX] = useState(0);
  const [content, setContent] = useState(0);
  const [view, setView] = useState(0);
  const edges = fadeEdges(x, content, view);
  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) =>
    setX(e.nativeEvent.contentOffset.x);
  return (
    <View
      testID={testID}
      accessibilityLabel={accessibilityLabel}
      onLayout={(e: LayoutChangeEvent) => setView(e.nativeEvent.layout.width)}
    >
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        onScroll={onScroll}
        scrollEventThrottle={32}
        onContentSizeChange={(w) => setContent(w)}
        contentContainerStyle={[{ alignItems: "center", gap: gap ?? m.sm }, contentStyle]}
      >
        {children}
      </ScrollView>
      {edges.start && <Fade side="start" bg={bg} />}
      {edges.end && <Fade side="end" bg={bg} />}
    </View>
  );
}

function Fade({ side, bg }: { side: "start" | "end"; bg: string }) {
  const m = useMetrics();
  return (
    <View
      pointerEvents="none"
      style={{
        position: "absolute",
        top: 0,
        bottom: 0,
        width: m.sp(FADE),
        [side === "end" ? "right" : "left"]: 0,
      }}
    >
      <Svg width="100%" height="100%" preserveAspectRatio="none">
        <Defs>
          <LinearGradient
            id="f"
            x1={side === "end" ? "0" : "1"}
            y1="0"
            x2={side === "end" ? "1" : "0"}
            y2="0"
          >
            <Stop offset="0" stopColor={bg} stopOpacity="0" />
            <Stop offset="1" stopColor={bg} stopOpacity="1" />
          </LinearGradient>
        </Defs>
        <Rect x="0" y="0" width="100%" height="100%" fill="url(#f)" />
      </Svg>
    </View>
  );
}
