import type { ListingCard as Card } from "@nivasgo/api-client";
import {
  bedsAvailableText,
  formatClock,
  formatDayMonth,
  formatDistance,
  formatPaise,
  freshnessText,
  t,
  type Locale,
  type MessageKey,
} from "@nivasgo/i18n";
import { router } from "expo-router";
import { Image, PixelRatio, Pressable, StyleSheet, View, useWindowDimensions } from "react-native";
import { Icon, type IconName } from "@/Icon";
import { acText, transitText, typeWho } from "@/listing-text";
import { useLocale } from "@/locale";
import { pickPhotoUrl } from "@/photo-core";
import { color, tokens } from "@/theme";
import { Txt } from "@/ui";

export { typeWho };

function ratingLine(locale: Locale, card: Pick<Card, "rating" | "review_count">): string | null {
  if (card.rating == null || !card.review_count) return null;
  return `★ ${t(locale, card.review_count === 1 ? "review.ratingLineOne" : "review.ratingLine", {
    rating: card.rating.toFixed(1),
    count: card.review_count,
  })}`;
}

function Cover({ card }: { card: Card }) {
  const { locale } = useLocale();
  const photo = card.cover_photo;
  const { width } = useWindowDimensions(); // a card photo is about as wide as the screen
  return (
    <View style={s.photo}>
      {photo ? (
        <Image
          source={{ uri: pickPhotoUrl(photo, width, PixelRatio.get()) }}
          style={StyleSheet.absoluteFill}
          accessibilityLabel={t(locale, "listing.photoAlt", {
            label: t(locale, `photo.label.${photo.label}` as MessageKey),
            name: card.name,
          })}
        />
      ) : (
        <Txt size="small" tone="muted">
          {t(locale, "card.noPhoto")}
        </Txt>
      )}
      {card.verified && (
        <View style={s.verified}>
          <Txt size="label">{t(locale, "verified")}</Txt>
        </View>
      )}
    </View>
  );
}

/** The card's spoken summary: name first, so device tests and screen readers find it by name. */
function cardLabel(locale: Locale, card: Card): string {
  const place = locale === "te" && card.locality_te ? card.locality_te : card.locality;
  return `${card.name}, ${typeWho(locale, card)}, ${place}, ${bedsAvailableText(locale, card.available_beds)}`;
}

/**
 * Listing card (home "Available now", shortlist), as the web's PlaceCard: photo with Verified, "Type · who" in
 * coral and the rating, the name, the nearest metro/railway/bus point, then the price a month, beds available
 * in green and when availability was updated.
 */
export function ListingCard({ card }: { card: Card }) {
  const { locale } = useLocale();
  const rating = ratingLine(locale, card);
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={cardLabel(locale, card)}
      onPress={() => router.push(`/listing/${card.slug}`)}
      style={s.card}
    >
      <Cover card={card} />
      <View style={s.body}>
        <View style={s.between}>
          <Txt size="label" tone="accent" style={{ flexShrink: 1 }}>
            {typeWho(locale, card)}
          </Txt>
          {rating && (
            <Txt size="label" tone="muted" weight="medium">
              {rating}
            </Txt>
          )}
        </View>
        <Txt size="h3">{card.name}</Txt>
        {card.transit && <Transit locale={locale} transit={card.transit} />}
        <Bottom locale={locale} card={card} />
      </View>
    </Pressable>
  );
}

function Transit({ locale, transit }: { locale: Locale; transit: NonNullable<Card["transit"]> }) {
  return (
    <View style={s.line}>
      <Icon name={transit.mode} size={16} tint={color["ink-muted"]} />
      <Txt size="small" tone="muted" style={{ flexShrink: 1 }}>
        {transitText(locale, transit)}
      </Txt>
    </View>
  );
}

function Bottom({ locale, card, from = false }: { locale: Locale; card: Card; from?: boolean }) {
  return (
    <View style={[s.bottom, from && s.rule]}>
      {card.rent_from_paise != null && (
        <Txt size="small" tone="muted">
          <Txt size="lead" weight="semibold" style={s.price}>
            {from
              ? t(locale, "result.fromRent", { price: formatPaise(card.rent_from_paise) })
              : formatPaise(card.rent_from_paise)}
          </Txt>
          {` ${t(locale, "card.aMonth")}`}
          {from && card.food_included ? `, ${t(locale, "result.mealsIncluded")}` : ""}
        </Txt>
      )}
      <Txt size="small">
        {card.fresh && card.available_beds === 0 ? (
          <Txt size="small" weight="semibold">
            {t(locale, "listing.noBedsNow")}
          </Txt>
        ) : (
          <Txt size="small" weight="semibold" tone="available">
            {bedsAvailableText(locale, card.available_beds)}
          </Txt>
        )}
        {card.availability_updated_at ? (
          <Txt size="small" tone="muted">
            {` · ${freshnessText(locale, card.availability_updated_at)}`}
          </Txt>
        ) : null}
      </Txt>
      {!card.fresh && (
        <Txt size="small" weight="semibold" tone="warn">
          {t(locale, "result.outOfDate")}
        </Txt>
      )}
    </View>
  );
}

/**
 * Search result, as the web's ResultRow stacked for phones: photo with Verified and "1 / N"; "Type · who" and the
 * rating, the name, the safety pill; the nearest transit point, and the distance from the person's office or
 * college when they chose one; up to five icon facts; then "From ₹X a month, meals included", beds available and
 * when they were updated.
 */
export function ResultCard({ card, fromName }: { card: Card; fromName?: string | null }) {
  const { locale } = useLocale();
  const rating = ratingLine(locale, card);
  const facts: { icon: IconName; text: string }[] = [
    ...(card.meals.length
      ? [{ icon: "meals" as const, text: t(locale, "result.mealsDay", { n: card.meals.length }) }]
      : []),
    { icon: card.has_ac ? ("snow" as const) : ("fan" as const), text: acText(locale, card) },
    ...(card.gate_closes_at
      ? [
          {
            icon: "gate" as const,
            text: t(locale, "result.gate", { time: formatClock(card.gate_closes_at) }),
          },
        ]
      : []),
    ...(card.cctv
      ? [
          {
            icon: "camera" as const,
            text: t(locale, "result.cctv", {
              n: card.cctv.cameras_working,
              date: formatDayMonth(locale, card.cctv.checked_at),
            }),
          },
        ]
      : []),
    ...(card.warden_on_site ? [{ icon: "warden" as const, text: t(locale, "result.warden") }] : []),
  ].slice(0, 5);
  const safety = card.safety_score != null ? card.safety_score.toFixed(1) : null;
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={cardLabel(locale, card)}
      onPress={() => router.push(`/listing/${card.slug}`)}
      style={s.card}
    >
      <View>
        <Cover card={card} />
        {card.photo_count > 1 && (
          <View style={s.count}>
            <Txt size="label" tone="onPrimary" style={s.price}>
              {t(locale, "result.photoCount", { n: card.photo_count })}
            </Txt>
          </View>
        )}
      </View>
      <View style={s.resultBody}>
        <View style={[s.between, { alignItems: "flex-start" }]}>
          <View style={{ flex: 1, gap: 2 }}>
            <Txt size="label" tone="accent">
              {typeWho(locale, card)}
            </Txt>
            {rating && (
              <Txt size="label" tone="muted" weight="medium">
                {rating}
              </Txt>
            )}
            <Txt size="h3">{card.name}</Txt>
          </View>
          {safety && (
            <View
              style={s.safety}
              accessible
              accessibilityLabel={t(locale, "result.safetyLabel", { score: safety })}
            >
              <Icon name="shield" size={14} tint={color.available} />
              <Txt size="label" tone="available">
                {t(locale, "result.safety", { score: safety })}
              </Txt>
            </View>
          )}
        </View>
        {/* One reference place for every card: then the card's own nearest point is left out. */}
        {card.transit && !(fromName && card.distance_m != null) && (
          <Transit locale={locale} transit={card.transit} />
        )}
        {fromName && card.distance_m != null && (
          <View style={s.line}>
            <Icon name="pin" size={16} />
            <Txt size="small" weight="semibold" style={{ flexShrink: 1 }}>
              {t(locale, "card.transit", {
                distance: formatDistance(locale, card.distance_m),
                place: fromName,
              })}
            </Txt>
          </View>
        )}
        <View style={s.facts}>
          {facts.map((f) => (
            <View key={f.text} style={s.line}>
              <Icon name={f.icon} size={16} tint={color["ink-muted"]} />
              <Txt size="small">{f.text}</Txt>
            </View>
          ))}
        </View>
        <Bottom locale={locale} card={card} from />
      </View>
    </Pressable>
  );
}

const s = StyleSheet.create({
  card: {
    borderRadius: tokens.radius.card,
    borderWidth: 1,
    borderColor: color.line,
    backgroundColor: color.surface,
    overflow: "hidden",
  },
  photo: {
    aspectRatio: 4 / 3,
    backgroundColor: color["surface-subtle"],
    justifyContent: "center",
    alignItems: "center",
  },
  verified: {
    position: "absolute",
    top: 12,
    left: 12,
    backgroundColor: color.surface,
    borderRadius: tokens.radius.chip,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  count: {
    position: "absolute",
    left: 8,
    bottom: 8,
    backgroundColor: color["overlay-strong"],
    borderRadius: tokens.radius.chip,
    paddingHorizontal: 10,
    paddingVertical: 2,
  },
  body: { padding: 16, gap: 4 },
  resultBody: { padding: 16, gap: 8 },
  between: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 8,
  },
  line: { flexDirection: "row", alignItems: "center", gap: 6 },
  facts: { flexDirection: "row", flexWrap: "wrap", columnGap: 16, rowGap: 6 },
  safety: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: color["available-bg"],
    borderRadius: tokens.radius.chip,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  bottom: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
    alignItems: "flex-end",
    columnGap: 12,
    rowGap: 4,
    paddingTop: 8,
  },
  rule: { borderTopWidth: 1, borderTopColor: color.line, paddingTop: 12 },
  price: { fontVariant: ["tabular-nums"] },
});
