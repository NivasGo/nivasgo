import { useState } from "react";
import { Pressable, View } from "react-native";
import { Sheet } from "@/Sheet";
import { Row } from "@/screen";
import { color, tokens, useMetrics } from "@/theme";
import { Txt } from "@/ui";

/**
 * Which properties Today shows (Srini, request 2026-12-13): "All properties" or one, as one compact line that opens
 * a sheet. It only filters Today; the header line that scopes the other screens is left alone.
 */
export function TodayFilter({
  label,
  allLabel,
  properties,
  current,
  onPick,
}: {
  label: string;
  allLabel: string;
  properties: { id: string; name: string; locality: string }[];
  /** A property id, or "all". */
  current: string;
  onPick: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const m = useMetrics();
  const name = properties.find((p) => p.id === current)?.name ?? allLabel;
  const pick = (id: string) => {
    onPick(id);
    setOpen(false);
  };
  return (
    <>
      <Pressable
        testID="today-filter"
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${name}`}
        onPress={() => setOpen(true)}
        style={{
          minHeight: tokens.touchTarget,
          flexDirection: "row",
          alignItems: "center",
          alignSelf: "flex-start",
          gap: m.sm,
          maxWidth: "100%",
          paddingHorizontal: m.md,
          borderRadius: tokens.radius.control,
          backgroundColor: color["surface-subtle"],
        }}
      >
        {/* A property name (typed by its owner) may end in "…"; "All properties" is shown in full. */}
        <Txt
          weight="semibold"
          numberOfLines={current === "all" ? undefined : 1}
          style={{ flexShrink: 1 }}
        >
          {name}
        </Txt>
        <Txt weight="semibold" style={{ color: color.ink }}>
          ▾
        </Txt>
      </Pressable>
      <Sheet open={open} onClose={() => setOpen(false)} title={label}>
        <View>
          <Row label={current === "all" ? `✓ ${allLabel}` : allLabel} onPress={() => pick("all")} />
          {properties.map((p) => (
            <Row
              key={p.id}
              label={p.id === current ? `✓ ${p.name}` : p.name}
              detail={p.locality}
              onPress={() => pick(p.id)}
            />
          ))}
        </View>
      </Sheet>
    </>
  );
}
