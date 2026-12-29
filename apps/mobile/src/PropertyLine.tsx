import { useState } from "react";
import { Pressable, View } from "react-native";
import { Sheet } from "@/Sheet";
import { useLocale } from "@/locale";
import { useOwner } from "@/owner";
import { Row } from "@/screen";
import { color, tokens, useMetrics } from "@/theme";
import { Txt } from "@/ui";

/**
 * The property being worked on, as one compact line (name and a chevron) at the top of owner screens (Srini,
 * 2026-12-07). With several properties a tap opens the list in a sheet; with one it is just the name.
 */
export function PropertyLine({ compact = false }: { compact?: boolean } = {}) {
  const { tr } = useLocale();
  const { properties, property, choose } = useOwner();
  const [open, setOpen] = useState(false);
  const m = useMetrics();
  if (!property) return null;
  const many = (properties?.length ?? 0) > 1;
  return (
    <>
      <Pressable
        testID="owner-property-line"
        accessibilityRole={many ? "button" : "text"}
        accessibilityLabel={`${tr("oc.switchProperty")}: ${property.name}`}
        disabled={!many}
        onPress={() => setOpen(true)}
        style={{
          minHeight: tokens.touchTarget,
          flexDirection: "row",
          alignItems: "center",
          gap: m.sp(6),
          // In the brand header (compact) it sits at the right end of the bar; otherwise at the start.
          alignSelf: compact ? "flex-end" : "flex-start",
          maxWidth: "100%",
        }}
      >
        <Txt weight="semibold" numberOfLines={1} style={{ flexShrink: 1 }}>
          {property.name}
        </Txt>
        {many && (
          <Txt weight="semibold" style={{ color: color.ink }}>
            ▾
          </Txt>
        )}
      </Pressable>
      <Sheet open={open} onClose={() => setOpen(false)} title={tr("oc.switchProperty")}>
        <View>
          {(properties ?? []).map((p) => (
            <Row
              key={p.id}
              label={p.id === property.id ? `✓ ${p.name}` : p.name}
              detail={p.locality}
              onPress={() => {
                choose(p.id);
                setOpen(false);
              }}
            />
          ))}
        </View>
      </Sheet>
    </>
  );
}
