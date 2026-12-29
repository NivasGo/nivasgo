import {
  getListing,
  joinWaitlist,
  problemCode,
  type ListingDetail,
  type ReviewSummary,
  type RoomType,
} from "@nivasgo/api-client";
import {
  bedsAvailableText,
  errorMessage,
  formatClock,
  formatClockRange,
  formatClockShort,
  formatDayMonth,
  formatDistance,
  formatPaise,
  listText,
  type Locale,
  type MessageKey,
} from "@nivasgo/i18n";
import { router, useLocalSearchParams } from "expo-router";
import { useState, type ReactNode } from "react";
import {
  FlatList,
  Image,
  PixelRatio,
  Pressable,
  ScrollView,
  Share,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { publicApi, useApi } from "@/data";
import { Icon, type IconName } from "@/Icon";
import { rentUnit, roomTypeText, transitText, typeWho } from "@/listing-text";
import { pickPhotoUrl } from "@/photo-core";
import { useLocale } from "@/locale";
import {
  daysSince,
  firstOpenRoom,
  isFullRoom,
  istDayKey,
  menuDays,
  roomKey,
  type DayKey,
} from "@/search-core";
import { useScreenEdges } from "@/in-tabs";
import { factColumns } from "@/layout-core";
import { useSession } from "@/session";
import { Sheet } from "@/Sheet";
import { useShortlisted } from "@/shortlist";
import { color, makeStyles, tokens, useMetrics } from "@/theme";
import { Button, StateView, Txt } from "@/ui";

const MEALS = ["breakfast", "lunch", "dinner"] as const;
const ASPECTS = [
  ["safety", "review.safety"],
  ["cleanliness", "review.cleanliness"],
  ["food", "review.food"],
  ["owner_warden", "review.ownerWarden"],
  ["value", "review.value"],
] as const;

/** The most of the sticky bar's width its button may take. */
const BAR_BUTTON_SHARE = 0.5;

function Section({ title, children }: { title: string; children: ReactNode }) {
  const s = useS();
  return (
    <View style={s.section}>
      <Txt size="h2" accessibilityRole="header">
        {title}
      </Txt>
      {children}
    </View>
  );
}

/**
 * Listing, following the approved web listing (docs/design/screens/web/Listing.dc.html,
 * apps/web/src/app/listing/[slug]/page.tsx) at phone width: photo carousel; title block; key facts grid;
 * "Choose a room" cards (Select, Notify me on a full room); safety and verification; food with today
 * highlighted; residents' scores; a sticky bottom bar with the selected room's price and Request to book, which
 * opens the cost sheet (the web booking panel's breakdown: monthly rent, deposit, total before move-in, split).
 */
export default function ListingScreen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const { locale, tr } = useLocale();
  const s = useS();
  const m = useMetrics();
  const q = useApi(() => getListing({ client: publicApi, path: { slug } }), `listing:${slug}`);
  const l = q.data;
  const shortlist = useShortlisted(l?.id);
  const [picked, setPicked] = useState<number | null>(null);
  const [costOpen, setCostOpen] = useState(false);
  const edges = useScreenEdges(["top", "left", "right"]);
  const { width: windowWidth } = useWindowDimensions();
  // The bar's button keeps its width but never takes more than this share, so a long Telugu label wraps inside it
  // and the price and room keep the rest.
  const barButtonMax = windowWidth * BAR_BUTTON_SHARE;

  if (q.loading && !l) return <StateView state="loading" />;
  if (!l)
    return (
      <SafeAreaView style={s.screen} edges={edges}>
        <StateView
          state="error"
          message={errorMessage(locale, q.error ?? "generic")}
          onRetry={q.reload}
        />
        <Button
          label={tr("notFound.home")}
          kind="secondary"
          onPress={() => router.navigate("/")}
          style={{ margin: m.lg }}
        />
      </SafeAreaView>
    );

  // Opens on the first room with a bed; a full room can't be picked, and the bar never shows one.
  const selected = picked ?? firstOpenRoom(l.rooms, l.fresh);
  const chosen = l.rooms[selected];
  const room = chosen && !isFullRoom(chosen, l.fresh) ? chosen : undefined;
  const canBook = !!room && l.fresh && (room.available_beds ?? 0) > 0;
  /** Availability is derived: every room type confirmed full says so, whichever one is picked. */
  const noBeds = l.fresh && l.rooms.every((r) => !r.available_beds);
  const updatedDays = daysSince(l.availability_updated_at ?? l.last_verified_at, new Date());
  const bedsUpdated =
    updatedDays == null
      ? null
      : updatedDays === 0
        ? tr("listing.bedsUpdated.today")
        : updatedDays === 1
          ? tr("listing.bedsUpdated.yesterday")
          : tr("listing.bedsUpdated.days", { days: updatedDays });
  const includesText = l.rent_includes.length
    ? listText(
        locale,
        l.rent_includes.map((x) => tr(`include.${x}` as MessageKey)),
      )
    : null;
  const locality = locale === "te" && l.locality_te ? l.locality_te : l.locality;
  const city = locale === "te" ? l.city_te : l.city;

  return (
    <SafeAreaView style={s.screen} edges={edges}>
      <View style={s.topBar}>
        <Pressable
          accessibilityRole="button"
          // Back to where the listing was opened from (search, Home, Shortlist): the tabs keep a history.
          accessibilityLabel={tr("app.back")}
          testID="listing-back"
          onPress={() => (router.canGoBack() ? router.back() : router.navigate("/"))}
          style={s.square}
        >
          <Txt size="h3">‹</Txt>
        </Pressable>
        <Txt weight="semibold" numberOfLines={1} style={{ flex: 1 }}>
          {l.name}
        </Txt>
      </View>
      <ScrollView contentContainerStyle={{ paddingBottom: m.xl }}>
        <Carousel listing={l}>
          {/* Share and Shortlist: icons on the photo, 44dp tap areas. */}
          <View style={s.onPhoto}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={tr("listing.share")}
              onPress={() =>
                void Share.share({
                  message: `${process.env.EXPO_PUBLIC_WEB_URL ?? "https://nivasgo.in"}/listing/${l.slug}`,
                  title: l.name,
                })
              }
              style={s.round}
              testID="listing-share"
            >
              <Icon name="share" size={m.tx(20)} />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={tr(
                shortlist.saved ? "shortlist.removeNamed" : "shortlist.addNamed",
                { name: l.name },
              )}
              onPress={shortlist.toggle}
              disabled={shortlist.busy}
              style={s.round}
              testID="listing-shortlist"
            >
              <Icon
                name="heart"
                size={m.tx(20)}
                tint={shortlist.saved ? color.accent : color.ink}
              />
            </Pressable>
          </View>
        </Carousel>

        <View style={s.body}>
          <View style={{ gap: m.sp(6) }}>
            <Txt size="label" tone="accent">
              {typeWho(locale, l)}
            </Txt>
            <Txt size="h1" accessibilityRole="header" testID="listing-title">
              {l.name}
            </Txt>
            {l.verified && (
              <View style={s.badge}>
                <Txt size="label">{tr("verified")}</Txt>
              </View>
            )}
            {l.reviews && (
              <Txt>
                <Txt tone="accent">★ </Txt>
                {tr(l.reviews.count === 1 ? "review.ratingLineOne" : "review.ratingLine", {
                  rating: l.reviews.rating.toFixed(1),
                  count: l.reviews.count,
                })}
              </Txt>
            )}
            {l.rent_from_paise != null && (
              <Txt size="label" tone="muted">
                <Txt size="lead" weight="semibold">
                  {tr("result.fromRent", { price: formatPaise(l.rent_from_paise) })}
                </Txt>
                {` ${tr("card.aMonth")}`}
              </Txt>
            )}
            <Txt tone="muted">
              {locality}, {city}
            </Txt>
            {l.transit[0] && (
              <View style={s.line}>
                <Icon name={l.transit[0].mode} size={m.tx(16)} tint={color["ink-muted"]} />
                <Txt tone="muted" style={{ flexShrink: 1 }}>
                  {transitText(locale, l.transit[0])}
                </Txt>
              </View>
            )}
            {l.fresh && bedsUpdated ? (
              <Txt weight="semibold" tone="available">
                {bedsUpdated}
              </Txt>
            ) : (
              <Txt weight="semibold" tone="warn">
                {tr("listing.outOfDate")}
              </Txt>
            )}
            {shortlist.error && (
              <Txt size="small" tone="danger" accessibilityRole="alert">
                {shortlist.error}
              </Txt>
            )}
          </View>

          {!l.fresh && (
            <View style={s.warn} accessibilityRole="alert">
              <Txt weight="semibold" tone="warn">
                {tr("listing.stale.title")}
              </Txt>
              <Txt size="small" tone="warn">
                {tr("listing.stale.body")}
              </Txt>
            </View>
          )}

          <KeyFacts listing={l} />
          {l.description && <Txt>{l.description}</Txt>}

          <Section title={tr("room.choose")}>
            {l.rooms.map((r, i) => (
              <RoomCard
                key={roomKey(r)}
                room={r}
                listing={l}
                on={i === selected}
                onSelect={() => setPicked(i)}
              />
            ))}
            {includesText && (
              <Txt size="small" tone="muted">
                {tr("rooms.includes", { items: includesText })}
              </Txt>
            )}
            <View style={s.line}>
              <Icon name="bolt" size={m.tx(16)} tint={color["ink-muted"]} />
              <Txt size="small" tone="muted" style={{ flexShrink: 1 }}>
                {electricityText(locale, tr, l)}
              </Txt>
            </View>
          </Section>

          <Safety listing={l} />
          {l.food_included && <Food listing={l} />}

          {l.amenities.length > 0 && (
            <Section title={tr("tab.amenities")}>
              <View style={s.twoCol}>
                {l.amenities.map((a) => (
                  <View key={a} style={[s.line, s.half]}>
                    <Icon name="check" size={m.tx(16)} tint={color["ink-muted"]} />
                    <Txt style={{ flexShrink: 1 }}>{tr(`amenity.${a}` as MessageKey)}</Txt>
                  </View>
                ))}
              </View>
            </Section>
          )}

          <Section title={tr("tab.rules")}>
            {rulesOf(tr, l).map((r) => (
              <Txt key={r}>• {r}</Txt>
            ))}
          </Section>

          <Section title={tr("reviews.title")}>
            {l.reviews ? (
              <Scores locale={locale} summary={l.reviews} />
            ) : (
              <Txt tone="muted">{tr("review.none")}</Txt>
            )}
          </Section>

          <Section title={tr("tab.location")}>
            <Txt size="small" tone="muted">
              {tr("location.approx")}
            </Txt>
            {l.nearby.map((n) => (
              <Txt key={n.name} size="small">
                {tr("location.distance", {
                  place: locale === "te" && n.name_te ? n.name_te : n.name,
                  distance: formatDistance(locale, n.distance_m),
                })}
              </Txt>
            ))}
          </Section>
          <Txt size="small" tone="muted">
            {tr("book.managed", { name: l.manager_name })}
          </Txt>
          <Txt size="small" tone="muted" testID="payee-owner">
            {tr("payee.owner", { name: l.payee_name })}
          </Txt>
        </View>
      </ScrollView>

      {l.rooms.length > 0 && (
        <View style={s.bar} accessibilityLabel={tr("book.bar")} testID="listing-bar">
          {/* Price and room: at most two lines, shrinking to fit; a tap opens the full cost sheet. The button never gives up width. */}
          <Pressable
            accessibilityRole={room ? "button" : "text"}
            accessibilityLabel={
              room
                ? `${tr("book.perMonth", { price: formatPaise(room.rent_paise) })}, ${roomTypeText(locale, room)}`
                : undefined
            }
            disabled={!room}
            onPress={() => setCostOpen(true)}
            style={{ flex: 1, flexShrink: 1, minWidth: 0 }}
            testID="bar-summary"
          >
            {room && (
              <>
                <Txt
                  weight="semibold"
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.75}
                  style={s.num}
                >
                  {tr("book.perMonth", { price: formatPaise(room.rent_paise) })}
                </Txt>
                <Txt size="small" tone="muted" numberOfLines={1}>
                  {roomTypeText(locale, room)}
                </Txt>
              </>
            )}
            {noBeds && (
              <Txt size="small" weight="semibold" testID="listing-no-beds">
                {tr("listing.noBedsNow")}
              </Txt>
            )}
          </Pressable>
          {canBook ? (
            <Button
              label={tr("requestToBook")}
              onPress={() => setCostOpen(true)}
              style={[s.barButton, { maxWidth: barButtonMax }]}
              testID="bar-book"
            />
          ) : (
            <Button
              label={tr("scheduleVisit")}
              onPress={() => router.push(`/request/${l.slug}?type=visit`)}
              style={[s.barButton, { maxWidth: barButtonMax }]}
              testID="bar-visit"
            />
          )}
        </View>
      )}
      {room && (
        <CostSheet
          open={costOpen}
          onClose={() => setCostOpen(false)}
          listing={l}
          room={room}
          updatedText={bedsUpdated}
          includes={includesText}
        />
      )}
    </SafeAreaView>
  );
}

/** Photos one per screen width, swiped sideways, with "n / N" and Verified. */
function Carousel({ listing: l, children }: { listing: ListingDetail; children?: ReactNode }) {
  const { tr } = useLocale();
  const s = useS();
  const { width } = useWindowDimensions();
  const [index, setIndex] = useState(0);
  if (l.photos.length === 0)
    return (
      <View style={[s.noPhoto, { width }]}>
        <Txt tone="muted">{tr("card.noPhoto")}</Txt>
        {children}
      </View>
    );
  return (
    <View>
      <FlatList
        horizontal
        pagingEnabled
        data={l.photos}
        keyExtractor={(p) => p.url}
        showsHorizontalScrollIndicator={false}
        onMomentumScrollEnd={(e) => setIndex(Math.round(e.nativeEvent.contentOffset.x / width))}
        renderItem={({ item }) => (
          <Image
            source={{ uri: pickPhotoUrl(item, width, PixelRatio.get()) }}
            style={{ width, aspectRatio: 4 / 3, backgroundColor: color["surface-subtle"] }}
            accessibilityLabel={tr("listing.photoAlt", {
              label: tr(`photo.label.${item.label}` as MessageKey),
              name: l.name,
            })}
          />
        )}
      />
      <View style={s.counter} accessibilityLiveRegion="polite">
        <Txt size="label" tone="onPrimary" style={s.num}>
          {`${index + 1} / ${l.photos.length}`}
        </Txt>
      </View>
      {children}
    </View>
  );
}

/** The six key facts, two per row (web: a 1/2/3-column grid of icon + title + lines). */
function KeyFacts({ listing: l }: { listing: ListingDetail }) {
  const { locale, tr } = useLocale();
  // As many columns as the width and the phone's font size leave room for (1 to 3, like the web grid).
  const { width } = useWindowDimensions();
  const s = useS();
  const m = useMetrics();
  // The cells hold text, so they grow with it: judged on the width in 360dp-text units (the same at 360dp).
  const cell =
    `${100 / factColumns((width * 160) / m.tx(160), Math.min(PixelRatio.getFontScale(), tokens.maxFontScale))}%` as const;
  const allChecks = l.verification.all_checks ?? [];
  const passed = allChecks.filter((c) => c.status === "valid" || c.status === "expiring").length;
  const cctv = l.verification.cctv;
  const sameDeposit = new Set(l.rooms.map((r) => r.deposit_paise)).size === 1;
  const facts: { icon: IconName; title: string; lines: string[] }[] = [
    {
      icon: "meals",
      title: tr("kf.meals"),
      lines:
        l.food_included && l.meals.length
          ? [
              tr("kf.mealsValue", { n: l.meals.length }),
              l.food_nonveg ? tr("kf.vegNonveg") : tr("kf.vegOnly"),
            ]
          : [tr("kf.noMeals")],
    },
    {
      icon: "shield",
      title: tr("kf.verified"),
      lines: l.verification.checked_at
        ? [
            tr("kf.verifiedOn", { date: formatDayMonth(locale, l.verification.checked_at) }),
            tr("kf.checksPassed", {
              passed: passed + (cctv ? 1 : 0),
              total: allChecks.length + 1,
            }),
          ]
        : [tr("kf.notVerified")],
    },
    {
      icon: "camera",
      title: tr("kf.cctv"),
      lines: cctv
        ? [
            tr("kf.cctvWorking", { working: cctv.cameras_working, total: cctv.cameras_total }),
            tr("kf.verifiedOn", { date: formatDayMonth(locale, cctv.checked_at) }),
          ]
        : [tr("kf.noCctv")],
    },
    {
      icon: "warden",
      title: tr("kf.warden"),
      lines: [l.warden_on_site ? tr("kf.wardenYes") : tr("kf.wardenNo")],
    },
    {
      icon: "gate",
      title: tr("kf.hours"),
      lines: [
        ...(l.gate_closes_at ? [tr("kf.gate", { time: formatClockShort(l.gate_closes_at) })] : []),
        ...(l.visitors_until
          ? [
              l.visitors_from
                ? tr("kf.visitorsRange", {
                    range: formatClockRange(l.visitors_from, l.visitors_until),
                  })
                : tr("kf.visitorsUntil", { until: formatClockShort(l.visitors_until) }),
            ]
          : []),
      ].concat(l.gate_closes_at || l.visitors_until ? [] : [tr("kf.noHours")]),
    },
    {
      icon: "wallet",
      title: tr("kf.deposit"),
      lines: [
        sameDeposit && l.rooms[0]
          ? tr("kf.depositAmount", { amount: formatPaise(l.rooms[0].deposit_paise) })
          : tr("kf.depositVaries"),
        tr("kf.notice", { days: l.notice_days }),
      ],
    },
  ];
  return (
    <View style={s.facts} accessibilityLabel={tr("kf.title")}>
      {facts.map((f) => (
        <View key={f.title} style={[s.fact, { width: cell }]}>
          <View style={s.factHead}>
            <View style={s.factIcon}>
              <Icon name={f.icon} size={m.tx(18)} tint={color.accent} />
            </View>
            <Txt size="label" tone="muted" style={{ flex: 1 }}>
              {f.title}
            </Txt>
          </View>
          {f.lines.map((line) => (
            <Txt key={line} size="small">
              {line}
            </Txt>
          ))}
        </View>
      ))}
    </View>
  );
}

/** A room type: title, AC and bathroom, price per bed, beds available, Select / Selected, Notify me if full. */
function RoomCard({
  room: r,
  listing: l,
  on,
  onSelect,
}: {
  room: RoomType;
  listing: ListingDetail;
  on: boolean;
  onSelect: () => void;
}) {
  const { locale, tr } = useLocale();
  const s = useS();
  const full = l.fresh && r.available_beds === 0;
  return (
    <View style={[s.room, on && s.roomOn, full && s.roomFull]}>
      <View style={s.between}>
        <Txt weight="semibold" style={{ flex: 1 }}>
          {roomTypeText(locale, r)}
        </Txt>
        {full && (
          <View style={s.fullTag}>
            <Txt size="label" tone="muted">
              {tr("room.fullTag")}
            </Txt>
          </View>
        )}
      </View>
      <Txt size="small" tone="muted">
        <Txt size="lead" weight="semibold" tone={full ? "muted" : "ink"} style={s.num}>
          {formatPaise(r.rent_paise)}
        </Txt>{" "}
        {rentUnit(locale, r.sharing)}
      </Txt>
      <Txt size="small" weight="semibold" tone={full ? "muted" : "available"}>
        {!l.fresh || r.available_beds == null
          ? tr("rooms.notConfirmed")
          : r.available_beds > 0
            ? bedsAvailableText(locale, r.available_beds)
            : r.next_available_on
              ? tr("rooms.fullFrom", { date: formatDayMonth(locale, r.next_available_on) })
              : tr("rooms.full")}
      </Txt>
      {!full && (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ selected: on }}
          accessibilityLabel={`${on ? tr("room.selected") : tr("room.select")}: ${roomTypeText(locale, r)}`}
          onPress={onSelect}
          style={[s.pill, on ? s.pillOn : s.pillOff]}
          testID={`room-select-${roomKey(r)}`}
        >
          <Txt weight="semibold" tone={on ? "onPrimary" : "ink"}>
            {on ? tr("room.selected") : tr("room.select")}
          </Txt>
        </Pressable>
      )}
      {full && <NotifyMe propertyId={l.id} room={r} />}
    </View>
  );
}

/** "Notify me" on a full room type: signed in, joins the waitlist; signed out, log in first. */
function NotifyMe({ propertyId, room }: { propertyId: string; room: RoomType }) {
  const { locale, tr } = useLocale();
  const s = useS();
  const m = useMetrics();
  const { user, withAuth } = useSession();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (done)
    return (
      <Txt size="small" weight="semibold" accessibilityRole="alert">
        {tr("room.notifyOn")}
      </Txt>
    );
  const notify = async () => {
    if (!user) return router.push("/login");
    setBusy(true);
    setError(null);
    const r = await withAuth((client) =>
      joinWaitlist({
        client,
        body: {
          property_id: propertyId,
          sharing: room.sharing,
          ac: room.ac,
          attached_bath: room.attached_bath,
          // The room type at this rent: a full room next to the same room type at another rent (#87).
          rent_paise: room.rent_paise,
        },
      }),
    );
    setBusy(false);
    if (r?.data) setDone(true);
    else if (!r) router.push("/login");
    else setError(errorMessage(locale, problemCode(r.error)));
  };
  return (
    <>
      <Pressable
        accessibilityRole="button"
        onPress={notify}
        disabled={busy}
        style={[s.pill, s.pillOff, busy && { opacity: 0.6 }]}
        testID={`notify-${roomKey(room)}`}
      >
        <View style={s.line}>
          <Icon name="bell" size={m.tx(18)} />
          <Txt weight="semibold">{tr("room.notifyMe")}</Txt>
        </View>
      </Pressable>
      {error && (
        <Txt size="small" tone="danger" accessibilityRole="alert">
          {error}
        </Txt>
      )}
    </>
  );
}

/** Safety and verification: each check with its state, CCTV, and when NivasGo checked. */
function Safety({ listing: l }: { listing: ListingDetail }) {
  const { locale, tr } = useLocale();
  const s = useS();
  const m = useMetrics();
  const cctv = l.verification.cctv;
  const rows: { key: string; title: string; text: string; state: "ok" | "expired" | "none" }[] = [
    ...(l.verification.all_checks ?? []).map((c) => {
      const ok = c.status === "valid" || c.status === "expiring";
      const expired = c.status === "expired";
      return {
        key: c.kind,
        title: tr(`check.${c.kind}`),
        state: ok ? ("ok" as const) : expired ? ("expired" as const) : ("none" as const),
        text: ok
          ? c.valid_until
            ? tr("check.validTill2", { date: formatDayMonth(locale, c.valid_until) })
            : tr("check.noExpiry")
          : expired
            ? tr("check.renewal")
            : tr("check.notYet"),
      };
    }),
    {
      key: "cctv",
      title: tr("check.cctvTitle"),
      state: cctv ? "ok" : "none",
      text: cctv
        ? tr("check.cctvResult", {
            working: cctv.cameras_working,
            total: cctv.cameras_total,
            date: formatDayMonth(locale, cctv.checked_at),
          })
        : tr("check.notYet"),
    },
  ];
  return (
    <Section title={tr("safety.section")}>
      <View style={s.panel}>
        {rows.map((r) => (
          <View key={r.key} style={s.check}>
            <View
              style={[
                s.checkIcon,
                r.state === "ok"
                  ? { backgroundColor: color["available-bg"] }
                  : r.state === "expired"
                    ? { backgroundColor: color["warn-bg"] }
                    : { backgroundColor: color["surface-subtle"] },
              ]}
            >
              <Icon
                name={r.state === "ok" ? "check" : r.state === "expired" ? "alert" : "clock"}
                size={m.tx(16)}
                tint={
                  r.state === "ok"
                    ? color.available
                    : r.state === "expired"
                      ? color["warn-text"]
                      : color["ink-muted"]
                }
              />
            </View>
            <View style={{ flex: 1 }}>
              <Txt size="small" weight="semibold">
                {r.title}
              </Txt>
              <Txt
                size="small"
                tone={r.state === "expired" ? "warn" : "muted"}
                weight={r.state === "expired" ? "semibold" : "regular"}
              >
                {r.text}
              </Txt>
            </View>
          </View>
        ))}
        {l.verification.checked_at && (
          <View style={s.line}>
            <Icon name="shield" size={m.tx(16)} tint={color["ink-muted"]} />
            <Txt size="small" tone="muted" style={{ flexShrink: 1 }}>
              {tr("safety.checkedBy", { date: formatDayMonth(locale, l.verification.checked_at) })}
            </Txt>
          </View>
        )}
      </View>
    </Section>
  );
}

/** Food: veg / non-veg, the meals, this week's menu from today (today highlighted), the full week behind a tap. */
function Food({ listing: l }: { listing: ListingDetail }) {
  const { locale, tr } = useLocale();
  const s = useS();
  const m = useMetrics();
  const [all, setAll] = useState(false);
  const today = istDayKey(new Date());
  const menu = l.food_menu as Partial<Record<DayKey, Record<string, string | null>>> | null;
  const days = menuDays(menu, today);
  const meals = l.meals.map((meal) => tr(`meal.${meal}`));
  const dayCard = (d: DayKey, highlight: boolean) => (
    <View key={d} style={[s.day, highlight && s.dayToday]}>
      <View style={s.between}>
        <Txt size="small" weight="semibold">
          {tr(`day.${d}`)}
        </Txt>
        {highlight && (
          <View style={s.todayTag}>
            <Txt size="label" tone="onPrimary">
              {tr("menu.today")}
            </Txt>
          </View>
        )}
      </View>
      {MEALS.filter((meal) => l.meals.includes(meal)).map((meal) => (
        <Txt key={meal} size="small" tone="muted">
          <Txt size="small">{tr(`meal.${meal}`)}:</Txt> {menu?.[d]?.[meal] ?? "—"}
        </Txt>
      ))}
    </View>
  );
  return (
    <Section title={tr("tab.food")}>
      <View style={[s.line, { flexWrap: "wrap" }]}>
        <View style={[s.tag, { backgroundColor: color["available-bg"] }]}>
          <Icon name="leaf" size={m.tx(14)} tint={color.available} />
          <Txt size="small" weight="semibold" tone="available">
            {tr("food.veg")}
          </Txt>
        </View>
        {l.food_nonveg && (
          <View style={[s.tag, { backgroundColor: color["danger-bg"] }]}>
            <Icon name="drumstick" size={m.tx(14)} tint={color.danger} />
            <Txt size="small" weight="semibold" tone="danger">
              {tr("food.nonveg")}
            </Txt>
          </View>
        )}
      </View>
      {meals.length > 0 && (
        <Txt size="small" tone="muted">
          {tr("menu.meals", { meals: listText(locale, meals) })}
        </Txt>
      )}
      {days.shown.length > 0 && (
        <View style={{ gap: m.sm }}>
          <Txt size="small" weight="semibold" testID="menu">
            {tr("menu.thisWeek")}
          </Txt>
          {(all ? days.all : days.shown).map((d) => dayCard(d, d === today))}
          {days.all.length > days.shown.length && (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: all }}
              onPress={() => setAll(!all)}
              style={s.link}
            >
              <Txt weight="semibold">{tr("menu.fullWeek")}</Txt>
            </Pressable>
          )}
        </View>
      )}
    </Section>
  );
}

/** Residents' scores: the rating, a bar per aspect, and how often deposits came back on time. */
function Scores({ locale, summary }: { locale: Locale; summary: ReviewSummary }) {
  const { tr } = useLocale();
  const s = useS();
  const m = useMetrics();
  const rows = ASPECTS.flatMap(([k, label]) =>
    summary[k] == null ? [] : [{ label, value: summary[k] as number }],
  );
  return (
    <View style={{ gap: m.sp(10) }}>
      <Txt size="small" tone="muted">
        {summary.count === 1 ? tr("reviews.basisOne") : tr("reviews.basis", { n: summary.count })}
      </Txt>
      <Txt weight="semibold">
        <Txt tone="accent">★ </Txt>
        {tr(summary.count === 1 ? "review.ratingLineOne" : "review.ratingLine", {
          rating: summary.rating.toFixed(1),
          count: summary.count,
        })}
      </Txt>
      {rows.map((r) => (
        <View key={r.label} style={s.score}>
          <Txt tone="muted" style={{ width: m.tx(locale === "te" ? 140 : 130) }}>
            {tr(r.label)}
          </Txt>
          <View style={s.track}>
            <View style={[s.fill, { width: `${(r.value / 5) * 100}%` }]} />
          </View>
          <Txt style={[s.num, { width: m.tx(32), textAlign: "right" }]}>{r.value.toFixed(1)}</Txt>
        </View>
      ))}
      {summary.deposit_refund_percent != null && (
        <View style={s.score}>
          <Txt tone="muted" style={{ flex: 1 }}>
            {tr("review.depositOnTime")}
          </Txt>
          <Txt weight="semibold">{summary.deposit_refund_percent}%</Txt>
        </View>
      )}
    </View>
  );
}

/** The cost sheet: the web booking panel's breakdown for the selected room, then Request to book. */
function CostSheet({
  open,
  onClose,
  listing: l,
  room: r,
  updatedText,
  includes,
}: {
  open: boolean;
  onClose: () => void;
  listing: ListingDetail;
  room: RoomType;
  updatedText: string | null;
  includes: string | null;
}) {
  const { locale, tr } = useLocale();
  const s = useS();
  const m = useMetrics();
  const full = l.fresh && r.available_beds === 0;
  const canBook = l.fresh && (r.available_beds ?? 0) > 0;
  const go = (href: `/request/${string}`) => {
    onClose();
    router.push(href);
  };
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={tr("book.selectedRoom")}
      testID="cost-sheet"
      footer={
        <View style={{ flex: 1, gap: m.sm }}>
          {canBook && (
            <Button
              label={tr("requestToBook")}
              onPress={() => go(`/request/${l.slug}?type=book&room=${roomKey(r)}`)}
              testID="sheet-book"
            />
          )}
          <Button
            kind={canBook ? "secondary" : "primary"}
            label={tr("scheduleVisit")}
            onPress={() => go(`/request/${l.slug}?type=visit`)}
            testID="sheet-visit"
          />
        </View>
      }
    >
      <View style={{ gap: m.sp(2) }}>
        <Txt size="lead" weight="semibold">
          {roomTypeText(locale, r)}
        </Txt>
        <Txt tone="muted">
          <Txt size="lead" weight="semibold" style={s.num}>
            {formatPaise(r.rent_paise)}
          </Txt>{" "}
          {rentUnit(locale, r.sharing)}
        </Txt>
        {l.fresh && r.available_beds != null && (
          <Txt size="small" weight="semibold" tone={full ? "muted" : "available"}>
            {full ? tr("rooms.full") : bedsAvailableText(locale, r.available_beds)}
            {updatedText ? (
              <Txt size="small" tone="muted">
                {` · ${updatedText}`}
              </Txt>
            ) : null}
          </Txt>
        )}
      </View>
      <View style={s.cost} testID="cost-box">
        <View style={s.costRow}>
          <Txt>{tr("book.monthlyRent")}</Txt>
          <Txt style={s.num} testID="cost-rent">
            {formatPaise(r.rent_paise)}
          </Txt>
        </View>
        {includes && (
          <Txt size="small" tone="muted">
            {tr("book.includes", { items: includes })}
          </Txt>
        )}
        <View style={s.costRow}>
          <View style={{ flex: 1 }}>
            <Txt>{tr("book.deposit")}</Txt>
            <Txt size="small" tone="muted">
              {tr("book.depositNote")}
            </Txt>
          </View>
          <Txt style={s.num} testID="cost-deposit">
            {formatPaise(r.deposit_paise)}
          </Txt>
        </View>
        <View style={[s.costRow, s.costTotal]}>
          <Txt weight="semibold">{tr("book.total")}</Txt>
          <Txt weight="semibold" style={s.num} testID="cost-total">
            {formatPaise(r.rent_paise + r.deposit_paise)}
          </Txt>
        </View>
        <Txt size="small" tone="muted">
          {tr("book.split", { amount: formatPaise(l.booking_amount_paise) })}
        </Txt>
      </View>
      {full && (
        <Txt size="small" tone="muted">
          {tr("book.full")}
        </Txt>
      )}
      <View style={{ gap: m.sm, marginTop: m.sm }}>
        <Txt size="small" tone="muted">
          {tr("book.payNothing")}
        </Txt>
        <Txt size="small">{tr("book.managed", { name: l.manager_name })}</Txt>
        <Txt size="small" tone="muted">
          {tr("payee.owner", { name: l.payee_name })}
        </Txt>
      </View>
    </Sheet>
  );
}

function electricityText(
  locale: Locale,
  tr: (k: MessageKey, p?: Record<string, string | number>) => string,
  l: ListingDetail,
): string {
  void locale;
  return l.electricity.terms === "included"
    ? tr("elec.included")
    : l.electricity.terms === "fixed" && l.electricity.fixed_paise != null
      ? tr("elec.fixed", { amount: formatPaise(l.electricity.fixed_paise) })
      : l.electricity.unit_paise != null
        ? tr("elec.meteredRate", { rate: formatPaise(l.electricity.unit_paise) })
        : tr("elec.metered");
}

function rulesOf(
  tr: (k: MessageKey, p?: Record<string, string | number>) => string,
  l: ListingDetail,
): string[] {
  return [
    ...(l.gate_closes_at ? [tr("rule.gate", { time: formatClock(l.gate_closes_at) })] : []),
    tr("rule.notice", { days: l.notice_days }),
    ...(l.visitors_until ? [tr("rule.visitors", { time: formatClock(l.visitors_until) })] : []),
    ...l.house_rules.map((r) => tr(`rule.${r}` as MessageKey)),
  ];
}

const useS = makeStyles((m) => ({
  screen: { flex: 1, backgroundColor: color.surface },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: m.xs,
    paddingHorizontal: m.xs,
    minHeight: m.tx(48),
  },
  onPhoto: { position: "absolute", top: m.sm, right: m.sm, flexDirection: "row", gap: m.sm },
  round: {
    width: m.tx(tokens.touchTarget),
    height: m.tx(tokens.touchTarget),
    borderRadius: m.tx(tokens.touchTarget) / 2,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: color.surface,
  },
  square: {
    width: m.tx(tokens.touchTarget),
    height: m.tx(tokens.touchTarget),
    alignItems: "center",
    justifyContent: "center",
  },
  noPhoto: {
    height: m.tx(180),
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: color["surface-subtle"],
  },
  counter: {
    position: "absolute",
    right: m.md,
    bottom: m.md,
    backgroundColor: color["overlay-strong"],
    borderRadius: tokens.radius.chip,
    paddingHorizontal: m.sp(10),
    paddingVertical: m.sp(2),
  },
  body: { padding: m.gutter, gap: m.sp(28) },
  badge: {
    alignSelf: "flex-start",
    backgroundColor: color["surface-subtle"],
    borderRadius: tokens.radius.chip,
    paddingHorizontal: m.sp(10),
    paddingVertical: m.xs,
  },
  line: { flexDirection: "row", alignItems: "center", gap: m.sp(6) },
  between: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: m.sm,
  },
  warn: {
    backgroundColor: color["warn-bg"],
    borderRadius: tokens.radius.card,
    padding: m.lg,
    gap: m.xs,
  },
  facts: {
    flexDirection: "row",
    flexWrap: "wrap",
    borderWidth: 1,
    borderColor: color.line,
    borderRadius: tokens.radius.card,
    overflow: "hidden",
  },
  fact: {
    gap: m.xs,
    padding: m.md,
    borderColor: color.line,
    borderBottomWidth: 1,
    borderRightWidth: 1,
  },
  factHead: { flexDirection: "row", alignItems: "center", gap: m.sm },
  factIcon: {
    width: m.tx(32),
    height: m.tx(32),
    borderRadius: tokens.radius.control,
    backgroundColor: color["accent-tint"],
    alignItems: "center",
    justifyContent: "center",
  },
  section: { gap: m.md },
  room: {
    gap: m.sp(6),
    padding: m.lg,
    borderRadius: tokens.radius.card,
    borderWidth: 1,
    borderColor: color.line,
    backgroundColor: color.surface,
  },
  // One dp less padding for the 2dp border, so the text does not move when a room is picked.
  roomOn: { borderColor: color.ink, borderWidth: 2, padding: m.lg - 1 },
  roomFull: { backgroundColor: color["surface-subtle"] },
  fullTag: {
    backgroundColor: color.line,
    borderRadius: tokens.radius.chip,
    paddingHorizontal: m.sp(10),
    paddingVertical: m.sp(2),
  },
  pill: {
    minHeight: tokens.touchTarget,
    borderRadius: tokens.radius.chip,
    alignItems: "center",
    justifyContent: "center",
    marginTop: m.xs,
  },
  pillOn: { backgroundColor: color.ink },
  pillOff: { borderWidth: 1, borderColor: color["line-input"], backgroundColor: color.surface },
  panel: {
    gap: m.sp(10),
    padding: m.lg,
    borderRadius: tokens.radius.panel,
    backgroundColor: color["surface-subtle"],
  },
  check: {
    flexDirection: "row",
    gap: m.md,
    padding: m.sp(14),
    borderRadius: tokens.radius.card,
    backgroundColor: color.surface,
  },
  checkIcon: {
    width: m.tx(32),
    height: m.tx(32),
    borderRadius: tokens.radius.chip,
    alignItems: "center",
    justifyContent: "center",
  },
  tag: {
    flexDirection: "row",
    alignItems: "center",
    gap: m.sp(6),
    borderRadius: tokens.radius.chip,
    paddingHorizontal: m.md,
    paddingVertical: m.xs,
  },
  day: {
    gap: m.xs,
    padding: m.md,
    borderRadius: tokens.radius.card,
    borderWidth: 1,
    borderColor: color.line,
  },
  dayToday: { borderColor: color.ink, borderWidth: 2, padding: m.md - 1 },
  todayTag: {
    backgroundColor: color.ink,
    borderRadius: tokens.radius.chip,
    paddingHorizontal: m.sm,
    paddingVertical: m.sp(2),
  },
  link: { minHeight: tokens.touchTarget, justifyContent: "center" },
  twoCol: { flexDirection: "row", flexWrap: "wrap", rowGap: m.sp(10) },
  half: { width: "50%", paddingRight: m.sm },
  score: { flexDirection: "row", alignItems: "center", gap: m.sp(10) },
  track: {
    flex: 1,
    height: m.tx(6),
    borderRadius: tokens.radius.chip,
    backgroundColor: color.line,
  },
  fill: { height: m.tx(6), borderRadius: tokens.radius.chip, backgroundColor: color.accent },
  cost: {
    gap: m.sp(10),
    padding: m.lg,
    marginTop: m.md,
    borderRadius: tokens.radius.card,
    backgroundColor: color["surface-subtle"],
  },
  costRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "baseline",
    gap: m.md,
  },
  costTotal: { borderTopWidth: 1, borderTopColor: color.line, paddingTop: m.sp(10) },
  bar: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: m.edge,
    paddingVertical: m.sp(10),
    gap: m.md,
    borderTopWidth: 1,
    borderTopColor: color.line,
    backgroundColor: color.surface,
  },
  num: { fontVariant: ["tabular-nums"] },
  /** The bar's button keeps its own width (never squeezed by the price text) and the touch-target height. */
  barButton: { flexShrink: 0, minHeight: tokens.touchTarget },
}));
