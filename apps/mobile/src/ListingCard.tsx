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
import { SHORT_HEIGHT, coverHeight, linesFor, priceFitsOneLine, SHRINK_TO } from "@/layout-core";
import { acText, transitText, typeWho } from "@/listing-text";
import { useLocale } from "@/locale";
import { pickPhotoUrl } from "@/photo-core";
import { color, makeStyles, tokens, useMetrics, useType } from "@/theme";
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
  const s = useS();
  const m = useMetrics();
  const photo = card.cover_photo;
  const { width, height } = useWindowDimensions(); // a card photo is about as wide as the screen
  // Lower on a short window, so the whole first card (photo, name, price, facts) shows on a small phone.
  const cover = coverHeight(width - 2 * m.pad, height);
  return (
    <View style={[s.photo, { height: cover }]}>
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
  const s = useS();
  const m = useMetrics();
  const { width } = useWindowDimensions();
  const pad = bodyPad(m.pad);
  const rating = ratingLine(locale, card);
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={cardLabel(locale, card)}
      onPress={() => router.push(`/listing/${card.slug}`)}
      style={s.card}
    >
      <Cover card={card} />
      <View style={{ padding: pad, gap: Math.round(pad / 4) }}>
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
        <CardName locale={locale} name={card.name} room={width - 2 * (m.pad + pad)} />
        {card.transit && <Transit locale={locale} transit={card.transit} />}
        <Bottom locale={locale} card={card} room={width - 2 * (m.pad + pad)} />
      </View>
    </Pressable>
  );
}

/** Padding inside a card: a share of the page padding (which follows the screen width). */
const bodyPad = (pagePad: number) => Math.round(pagePad * 0.8);

/** The property name: one line (shrinking a little) when it fits, else it wraps cleanly; the card opens it in full. */
function CardName({ locale, name, room }: { locale: Locale; name: string; room: number }) {
  const type = useType();
  const size = type(locale, "regular", "h3").fontSize;
  const lines = linesFor(name, locale, size, room, 2);
  return (
    <Txt
      size="h3"
      numberOfLines={lines}
      adjustsFontSizeToFit={lines === 1}
      minimumFontScale={SHRINK_TO}
    >
      {name}
    </Txt>
  );
}

function Transit({ locale, transit }: { locale: Locale; transit: NonNullable<Card["transit"]> }) {
  const s = useS();
  const m = useMetrics();
  return (
    <View style={s.line}>
      <Icon name={transit.mode} size={m.tx(16)} tint={color["ink-muted"]} />
      <Txt size="small" tone="muted" style={{ flexShrink: 1 }}>
        {transitText(locale, transit)}
      </Txt>
    </View>
  );
}

function Bottom({
  locale,
  card,
  room,
  from = false,
  tight = false,
}: {
  locale: Locale;
  card: Card;
  /** Width the text has, to give the price line one line when it fits. */
  room: number;
  from?: boolean;
  /** Right under the name on a short screen: no rule above, no extra space. */
  tight?: boolean;
}) {
  const { fontScale } = useWindowDimensions();
  const s = useS();
  const type = useType();
  const price =
    card.rent_from_paise != null
      ? from
        ? t(locale, "result.fromRent", { price: formatPaise(card.rent_from_paise) })
        : formatPaise(card.rent_from_paise)
      : "";
  // "per bed / month · Meals included": smaller type after the bold price.
  const note = `${t(locale, "card.aMonth")}${
    from && card.food_included ? ` · ${t(locale, "result.mealsIncludedCap")}` : ""
  }`;
  const oneLine = priceFitsOneLine(
    price,
    note,
    locale,
    type(locale, "semibold", "lead").fontSize,
    type(locale, "regular", "label").fontSize,
    room,
    fontScale,
  );
  return (
    <View style={[s.bottom, from && !tight && s.rule, tight && { paddingTop: 0 }]}>
      {card.rent_from_paise != null && (
        <Txt
          size="label"
          tone="muted"
          style={s.fullRow}
          numberOfLines={oneLine ? 1 : undefined}
          adjustsFontSizeToFit={oneLine}
          minimumFontScale={SHRINK_TO}
        >
          <Txt size="lead" weight="semibold" style={s.price}>
            {price}
          </Txt>
          {` ${note}`}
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
  const { width, height } = useWindowDimensions();
  const s = useS();
  const m = useMetrics();
  const short = height < SHORT_HEIGHT;
  const pad = bodyPad(m.pad);
  const room = width - 2 * (m.pad + pad);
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
  const safetyPill = safety ? (
    <View
      style={[s.safety, short ? s.onPhoto : { marginLeft: "auto" }]}
      accessible
      accessibilityLabel={t(locale, "result.safetyLabel", { score: safety })}
    >
      <Icon name="shield" size={m.tx(14)} tint={color.available} />
      <Txt size="label" tone="available">
        {t(locale, "result.safety", { score: safety })}
      </Txt>
    </View>
  ) : null;
  const transitShown = card.transit && !(fromName && card.distance_m != null) ? card.transit : null;
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={cardLabel(locale, card)}
      onPress={() => router.push(`/listing/${card.slug}`)}
      style={s.card}
    >
      <View>
        <Cover card={card} />
        {/* On a short screen the safety score sits on the photo, so the text below needs one row less. */}
        {short && safetyPill}
        {/* On a short screen kind, who and the rating sit on the photo too (bottom left; the count moves right). */}
        {short && (
          <View style={s.kindOnPhoto}>
            <Txt size="label" tone="onPrimary">
              {[typeWho(locale, card), rating].filter(Boolean).join("  ")}
            </Txt>
          </View>
        )}
        {card.photo_count > 1 && (
          <View style={[s.count, short && { left: undefined, right: m.sm }]}>
            <Txt size="label" tone="onPrimary" style={s.price}>
              {t(locale, "result.photoCount", { n: card.photo_count })}
            </Txt>
          </View>
        )}
      </View>
      <View
        style={{
          padding: short ? Math.round(pad * 0.75) : pad,
          gap: Math.round(pad / (short ? 4 : 3)),
        }}
      >
        <View style={{ gap: m.sp(2) }}>
          {/* Kind and who, the rating and the safety score share a row (they wrap when short of room), so the
              name below gets the full width and a short name never wraps. */}
          {!short && (
            <View style={[s.between, { flexWrap: "wrap" }]}>
              <Txt size="label" tone="accent" style={{ flexShrink: 1 }}>
                {typeWho(locale, card)}
              </Txt>
              {rating && (
                <Txt size="label" tone="muted" weight="medium">
                  {rating}
                </Txt>
              )}
              {safetyPill}
            </View>
          )}
          <CardName locale={locale} name={card.name} room={room} />
        </View>
        {short && <Bottom locale={locale} card={card} room={room} from tight />}
        {/* One reference place for every card: then the card's own nearest point is left out. */}
        {transitShown && !short && <Transit locale={locale} transit={transitShown} />}
        {fromName && card.distance_m != null && (
          <View style={s.line}>
            <Icon name="pin" size={m.tx(16)} />
            <Txt size="small" weight="semibold" style={{ flexShrink: 1 }}>
              {t(locale, "card.transit", {
                distance: formatDistance(locale, card.distance_m),
                place: fromName,
              })}
            </Txt>
          </View>
        )}
        {short ? (
          // Every fact still shows, as one line that wraps: icons give way to " · " on a short screen.
          <Txt size="label">
            {[
              ...(transitShown ? [transitText(locale, transitShown)] : []),
              ...facts.map((f) => f.text),
            ].join(" · ")}
          </Txt>
        ) : (
          <View style={s.facts}>
            {facts.map((f) => (
              <View key={f.text} style={s.line}>
                <Icon name={f.icon} size={m.tx(16)} tint={color["ink-muted"]} />
                <Txt size="small">{f.text}</Txt>
              </View>
            ))}
          </View>
        )}
        {!short && <Bottom locale={locale} card={card} room={room} from />}
      </View>
    </Pressable>
  );
}

const useS = makeStyles((m) => ({
  card: {
    borderRadius: tokens.radius.card,
    borderWidth: 1,
    borderColor: color.line,
    backgroundColor: color.surface,
    overflow: "hidden",
  },
  photo: {
    backgroundColor: color["surface-subtle"],
    justifyContent: "center",
    alignItems: "center",
  },
  verified: {
    position: "absolute",
    top: m.md,
    left: m.md,
    backgroundColor: color.surface,
    borderRadius: tokens.radius.chip,
    paddingHorizontal: m.sp(10),
    paddingVertical: m.xs,
  },
  count: {
    position: "absolute",
    left: m.sm,
    bottom: m.sm,
    backgroundColor: color["overlay-strong"],
    borderRadius: tokens.radius.chip,
    paddingHorizontal: m.sp(10),
    paddingVertical: m.sp(2),
  },
  between: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: m.sm,
  },
  line: { flexDirection: "row", alignItems: "center", gap: m.sp(6) },
  facts: { flexDirection: "row", flexWrap: "wrap", columnGap: m.md, rowGap: m.sp(2) },
  safety: {
    flexDirection: "row",
    alignItems: "center",
    gap: m.xs,
    backgroundColor: color["available-bg"],
    borderRadius: tokens.radius.chip,
    paddingHorizontal: m.sp(10),
    paddingVertical: m.xs,
  },
  fullRow: { width: "100%" },
  onPhoto: { position: "absolute", top: m.md, right: m.md },
  kindOnPhoto: {
    position: "absolute",
    left: m.sm,
    bottom: m.sm,
    maxWidth: "75%",
    backgroundColor: color["overlay-strong"],
    borderRadius: tokens.radius.chip,
    paddingHorizontal: m.sp(10),
    paddingVertical: m.sp(2),
  },
  bottom: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
    alignItems: "flex-end",
    columnGap: m.md,
    rowGap: m.xs,
    paddingTop: m.sm,
  },
  rule: { borderTopWidth: 1, borderTopColor: color.line, paddingTop: m.md },
  price: { fontVariant: ["tabular-nums"] },
}));
