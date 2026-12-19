import type { Place } from "@nivasgo/api-client";
import type { MessageKey } from "@nivasgo/i18n";
import { Pressable, StyleSheet, View } from "react-native";
import { Icon, type IconName } from "@/Icon";
import { placeName } from "@/listing-text";
import { useLocale } from "@/locale";
import { placeKind, splitTyped } from "@/place-core";
import { color } from "@/theme";
import { Txt } from "@/ui";

const ICONS: Record<string, IconName> = {
  college: "college",
  office: "office",
  metro: "metro",
  railway: "railway",
  bus: "bus",
  listing: "home",
};

/**
 * One suggestion (app follows web PR #255): an icon, the full name (it wraps) with the typed letters in bold, and
 * under it the type, the city and the count of places ("Area · Hyderabad · 18 places"). 56px or taller.
 */
export function PlaceRow({
  place,
  q = "",
  onPick,
}: {
  place: Place;
  q?: string;
  onPick: (p: Place) => void;
}) {
  const { locale, tr } = useLocale();
  const kind = placeKind(place);
  const meta: string[] = [tr(`where.kind.${kind}` as MessageKey)];
  if (place.secondary) meta.push(place.secondary);
  if (place.places != null) {
    const key = place.kind === "landmark" ? "where.within" : "where.places";
    meta.push(
      tr(place.places === 1 ? (`${key}.one` as MessageKey) : (key as MessageKey), {
        count: place.places,
      }),
    );
  }
  const [before, typed, after] = splitTyped(placeName(locale, place), q);
  const area = kind === "locality" || kind === "area" || kind === "place";
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => onPick(place)}
      style={({ pressed }) => [st.row, pressed && { backgroundColor: color["surface-subtle"] }]}
      testID={`place-row-${place.slug ?? place.name}`}
    >
      <Icon name={ICONS[kind] ?? "pin"} size={20} tint={area ? color["accent-text"] : color.ink} />
      <View style={st.text}>
        <Txt>
          {before}
          {typed ? <Txt weight="bold">{typed}</Txt> : null}
          {after}
        </Txt>
        <Txt size="small" tone="muted">
          {meta.join(" · ")}
        </Txt>
      </View>
    </Pressable>
  );
}

const st = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 12,
    minHeight: 56,
    paddingVertical: 10,
  },
  text: { flex: 1, gap: 2 },
});
