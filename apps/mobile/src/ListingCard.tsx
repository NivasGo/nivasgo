import type { ListingCard as Card } from "@nivasgo/api-client";
import { bedsAvailableText, formatDistance, formatPaise, freshnessText, t } from "@nivasgo/i18n";
import { router } from "expo-router";
import { Image, Pressable, StyleSheet, View } from "react-native";
import { useLocale } from "@/locale";
import { color } from "@/theme";
import { Txt, styles as ui } from "@/ui";

/** Result card (docs/design/screens/tenant/Results.dc.html). `compact` = home carousel tile. */
export function ListingCard({ card, compact = false }: { card: Card; compact?: boolean }) {
  const { locale } = useLocale();
  const place = locale === "te" && card.locality_te ? card.locality_te : card.locality;
  const where =
    card.distance_m != null ? `${place} · ${formatDistance(locale, card.distance_m)}` : place;
  const photoAlt = t(locale, "listing.photoAlt", {
    label: t(locale, "photo.label.room"),
    name: card.name,
  });
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`${card.name}, ${where}, ${bedsAvailableText(locale, card.available_beds)}`}
      onPress={() => router.push(`/listing/${card.slug}`)}
      style={[ui.card, compact ? s.compact : s.full]}
    >
      <View style={compact ? s.photoCompact : s.photo}>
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
          <View style={[ui.badge, s.badge]}>
            <Txt size="label" weight="semibold" tone="primary">
              {t(locale, "verified")}
            </Txt>
          </View>
        )}
        {!compact && card.photo_count > 0 && (
          <View style={s.count}>
            <Txt size="small" tone="onPrimary">
              {t(locale, "card.photos", { n: card.photo_count })}
            </Txt>
          </View>
        )}
      </View>
      <View style={s.body}>
        <Txt weight="semibold" size="body" numberOfLines={1}>
          {card.name}
        </Txt>
        <Txt size="small" tone="muted" numberOfLines={1}>
          {where}
        </Txt>
        <View style={s.row}>
          <Txt size="small" weight="medium" tone="available">
            {bedsAvailableText(locale, card.available_beds)}
          </Txt>
          {card.rent_from_paise != null && (
            <Txt size="body" weight="bold">
              {formatPaise(card.rent_from_paise)}
              <Txt size="small" tone="muted">
                {" "}
                {t(locale, "card.perBed")}
              </Txt>
            </Txt>
          )}
        </View>
        {!compact && card.last_verified_at && (
          <Txt size="small" tone="muted">
            {freshnessText(locale, card.last_verified_at)}
          </Txt>
        )}
      </View>
    </Pressable>
  );
}

const s = StyleSheet.create({
  full: { width: "100%" },
  compact: { width: 240 },
  photo: { height: 180, backgroundColor: color["surface-subtle"], justifyContent: "center" },
  photoCompact: {
    height: 140,
    backgroundColor: color["surface-subtle"],
    justifyContent: "center",
  },
  noPhoto: { textAlign: "center" },
  badge: { position: "absolute", left: 8, top: 8, backgroundColor: color.surface },
  count: {
    position: "absolute",
    right: 8,
    bottom: 8,
    backgroundColor: color.scrim,
    borderRadius: 4,
    paddingHorizontal: 6,
  },
  body: { padding: 12, gap: 4 },
  row: { flexDirection: "row", justifyContent: "space-between", alignItems: "baseline", gap: 8 },
});
