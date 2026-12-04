import type { ListingCard as Card } from "@nivasgo/api-client";
import { bedsAvailableText, formatDistance, formatPaise, t, type Locale } from "@nivasgo/i18n";
import { router } from "expo-router";
import { Image, Pressable, StyleSheet, View } from "react-native";
import { useLocale } from "@/locale";
import { color, tokens } from "@/theme";
import { Txt } from "@/ui";

/** "Hostel · Women": the kind of place, then who can stay. */
export function typeWho(locale: Locale, card: Pick<Card, "kind" | "gender_policy">): string {
  return `${t(locale, `kind.${card.kind}`)} · ${t(locale, `who.${card.gender_policy}`)}`;
}

function sharing(locale: Locale, options: number[]): string {
  const shared = options.filter((n) => n > 1);
  return [
    ...(options.includes(1) ? [t(locale, "sharing.single")] : []),
    ...(shared.length ? [t(locale, "sharing.n", { n: shared.join(" & ") })] : []),
  ].join(" · ");
}

/**
 * Listing card, as on the web (section 8): photo with a Verified pill, "Type · who" in coral, the name,
 * "Area · rooms", then the price a month and beds available. `compact` = home carousel width.
 */
export function ListingCard({ card, compact = false }: { card: Card; compact?: boolean }) {
  const { locale } = useLocale();
  const place = locale === "te" && card.locality_te ? card.locality_te : card.locality;
  const where =
    card.distance_m != null ? `${place} · ${formatDistance(locale, card.distance_m)}` : place;
  const rooms = [
    sharing(locale, card.sharing_options),
    card.food_included ? t(locale, "card.mealsIncluded") : null,
  ]
    .filter(Boolean)
    .join(", ");
  const photoAlt = t(locale, "listing.photoAlt", {
    label: t(locale, "photo.label.room"),
    name: card.name,
  });
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`${card.name}, ${typeWho(locale, card)}, ${where}, ${bedsAvailableText(locale, card.available_beds)}`}
      onPress={() => router.push(`/listing/${card.slug}`)}
      style={compact ? s.compact : s.full}
    >
      <View style={s.photo}>
        {card.cover_photo ? (
          <Image
            source={{ uri: card.cover_photo.url }}
            style={StyleSheet.absoluteFill}
            accessibilityLabel={photoAlt}
          />
        ) : (
          <Txt size="small" tone="muted" style={s.noPhoto}>
            {t(locale, "card.noPhoto")}
          </Txt>
        )}
        {card.verified && (
          <View style={s.badge}>
            <Txt size="label">{t(locale, "verified")}</Txt>
          </View>
        )}
      </View>
      <View style={s.body}>
        <Txt size="label" tone="accent">
          {typeWho(locale, card)}
        </Txt>
        <Txt size="h3" numberOfLines={1}>
          {card.name}
        </Txt>
        <Txt tone="muted" numberOfLines={1}>
          {rooms ? `${where} · ${rooms}` : where}
        </Txt>
        <View style={s.row}>
          {card.rent_from_paise != null ? (
            <Txt size="lead" weight="semibold" style={s.price}>
              {formatPaise(card.rent_from_paise)}
              <Txt size="small" tone="muted">
                {" "}
                {t(locale, "card.aMonth")}
              </Txt>
            </Txt>
          ) : (
            <View />
          )}
          <Txt size="small" weight="semibold" tone="available">
            {bedsAvailableText(locale, card.available_beds)}
          </Txt>
        </View>
        {!card.fresh && (
          <Txt size="small" weight="semibold" tone="warn">
            {t(locale, "result.outOfDate")}
          </Txt>
        )}
      </View>
    </Pressable>
  );
}

const s = StyleSheet.create({
  full: { gap: 12 },
  compact: { width: 280, gap: 12 },
  photo: {
    height: 230,
    borderRadius: tokens.radius.photo,
    overflow: "hidden",
    backgroundColor: color["surface-subtle"],
    justifyContent: "center",
    alignItems: "center",
  },
  noPhoto: { textAlign: "center" },
  badge: {
    position: "absolute",
    top: 12,
    left: 12,
    backgroundColor: color.surface,
    borderRadius: tokens.radius.chip,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  body: { gap: 2 },
  row: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "baseline",
    paddingTop: 6,
    gap: 8,
  },
  price: { fontVariant: ["tabular-nums"] },
});
