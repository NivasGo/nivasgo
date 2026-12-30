import { useEffect, useState } from "react";
import { PanResponder, View } from "react-native";
import { color, tokens, useMetrics } from "@/theme";
import { Txt } from "@/ui";

/** The thumb's size at 360dp (it scales with the screen). */
const THUMB = 28;

/**
 * A labelled slider (44px tall touch area). React Native has none built in, so this draws the track and moves the
 * thumb with a pan responder; screen readers get an adjustable control with +/- actions.
 */
export function Slider({
  label,
  shown,
  value,
  min,
  max,
  step,
  onChange,
  testID,
}: {
  label: string;
  shown: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (n: number) => void;
  testID?: string;
}) {
  const m = useMetrics();
  const thumb = m.tx(THUMB);
  const [width, setWidth] = useState(0);
  // The responder is made once, so it reads the latest props through a ref (set after each render).
  const [live] = useState(() => ({ current: { width, thumb, min, max, step, onChange } }));
  useEffect(() => {
    // The pan responder is created once and must see the latest props (it is not read while rendering).
    // eslint-disable-next-line react-hooks/immutability
    live.current = { width, thumb, min, max, step, onChange };
  });
  const span = Math.max(1, width - thumb);

  const [pan] = useState(() => {
    const at = (x: number) => {
      const { width: w, thumb: th, min: lo, max: hi, step: st, onChange: change } = live.current;
      const k = Math.min(1, Math.max(0, (x - th / 2) / Math.max(1, w - th)));
      const snapped = Math.round((lo + k * (hi - lo)) / st) * st;
      change(Math.min(hi, Math.max(lo, Number(snapped.toFixed(4)))));
    };
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (e) => at(e.nativeEvent.locationX),
      onPanResponderMove: (e) => at(e.nativeEvent.locationX),
    });
  });

  const k = (value - min) / (max - min);
  return (
    <View style={{ gap: m.sp(2) }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
        <Txt weight="semibold" size="small">
          {label}
        </Txt>
        <Txt size="small" tone="muted">
          {shown}
        </Txt>
      </View>
      <View
        testID={testID}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={label}
        accessibilityValue={{ min, max, now: value, text: shown }}
        accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
        onAccessibilityAction={(e) => {
          const dir = e.nativeEvent.actionName === "increment" ? 1 : -1;
          onChange(Math.min(max, Math.max(min, Number((value + dir * step).toFixed(4)))));
        }}
        onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
        style={{ height: tokens.touchTarget, justifyContent: "center" }}
        {...pan.panHandlers}
      >
        <View
          pointerEvents="none"
          style={{ height: m.tx(4), borderRadius: 2, backgroundColor: color["line-input"] }}
        />
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            left: Math.min(span, Math.max(0, k * span)),
            width: thumb,
            height: thumb,
            borderRadius: thumb / 2,
            backgroundColor: color.surface,
            borderWidth: 2,
            borderColor: color.ink,
          }}
        />
      </View>
    </View>
  );
}
