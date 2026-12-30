import {
  listLocalities,
  listShortcuts,
  searchListings,
  type ListingCard as Card,
  type LocalitySummary,
} from "@nivasgo/api-client";
import { formatDate, formatPaise, moveInQuickPicks, type MessageKey } from "@nivasgo/i18n";
import { router } from "expo-router";
import { useState } from "react";
import type { LayoutChangeEvent } from "react-native";
import {
  Image,
  ImageBackground,
  Pressable,
  RefreshControl,
  ScrollView,
  useWindowDimensions,
  View,
} from "react-native";
import { placeParams, WherePicker } from "@/WherePicker";
import { SafeAreaView } from "react-native-safe-area-context";
import { SideScroll } from "@/SideScroll";
import { Calendar } from "@/DatePicker";
import { FilterChip } from "@/FilterChip";
import { SHORT_HEIGHT, tileColumns } from "@/layout-core";
import { SearchBar, SearchSegment } from "@/SearchBar";
import { FooterLinks } from "@/FooterLinks";
import { Icon, type IconName } from "@/Icon";
import { ListingCard } from "@/ListingCard";
import { placeName } from "@/listing-text";
import { publicApi, useApi, useCity } from "@/data";
import { useLocale } from "@/locale";
import { BUDGETS, istDatePlus, KINDS, toParams, type Kind } from "@/search-core";
import { Option, RangeChips, Segmented, Sheet } from "@/Sheet";
import { color, makeStyles, tokens, useMetrics } from "@/theme";
import { Button, StateView, Txt } from "@/ui";

// docs/design/photos through app/photos.py (apps/api/scripts/site_photos.py). No people.
const BAND = require("../../assets/site/room-two-beds-rug.webp");
const TILES: { kind: Kind; photo: number }[] = [
  { kind: "pg", photo: require("../../assets/site/room-green-two-beds.webp") },
  { kind: "hostel", photo: require("../../assets/site/room-bunks-window.webp") },
  { kind: "coliving", photo: require("../../assets/site/desk-laptop.webp") },
  { kind: "student_housing", photo: require("../../assets/site/room-desk-bright.webp") },
];
const TRUST: { icon: IconName; title: MessageKey; text: MessageKey }[] = [
  { icon: "shield", title: "trust.verified.title", text: "trust.verified.text" },
  { icon: "refresh", title: "trust.real.title", text: "trust.real.text" },
  { icon: "eye", title: "trust.visit.title", text: "trust.visit.text" },
  { icon: "tag-off", title: "trust.broker.title", text: "trust.broker.text" },
];
const AREA_TABS = 5;
const CARDS_PER_AREA = 4;

/**
 * Tenant home, following the approved web home (docs/design/screens/web/Home.dc.html, apps/web/src/app/page.tsx)
 * at phone width: the photo band; the search card (type tabs, then Where, Who's staying, Move in and Budget
 * stacked, Search); the trust strip as 2×2; "Available now near you" with area tabs (beds confirmed in the last
 * 24 hours); "Near your college or office"; the kinds of place. Every number is live; a section with nothing to
 * show is left out.
 */
export default function Home() {
  // A short phone (360x640) gets a smaller headline, so the Search button is on the first screen in every language.
  const short = useWindowDimensions().height < SHORT_HEIGHT;
  const { locale, tr } = useLocale();
  const s = useS();
  const m = useMetrics();
  const { city } = useCity();
  const localities = useApi(
    () => listLocalities({ client: publicApi, path: { city } }),
    `loc:${city}`,
  );
  const shortcuts = useApi(
    () => listShortcuts({ client: publicApi, path: { city } }),
    `sc:${city}`,
  );
  const busiest = [...(localities.data ?? [])]
    .filter((l) => l.listings > 0)
    .sort((a, b) => b.listings - a.listings || b.available_beds - a.available_beds)
    .slice(0, AREA_TABS + 3);
  // "Available now near you": the busiest areas with beds confirmed in the last 24 hours (as the web).
  const panels = useApi(
    async () => {
      const all = await Promise.all(
        busiest.map(async (area) => {
          const { data } = await searchListings({
            client: publicApi,
            query: {
              city,
              locality: area.slug,
              confirmed_within_hours: 24,
              sort: "updated",
              limit: CARDS_PER_AREA,
            },
          });
          return { area, items: data?.items ?? [] };
        }),
      );
      return { data: all.filter((p) => p.items.length > 0).slice(0, AREA_TABS) };
    },
    `now:${city}:${busiest.map((a) => a.slug).join(",")}`,
  );
  const go = (params: Record<string, string>) =>
    router.push({ pathname: "/search", params: { city, ...params } });

  return (
    <SafeAreaView style={s.screen} edges={["left", "right"]}>
      <ScrollView
        contentContainerStyle={{ paddingBottom: m.sp(40) }}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={false}
            onRefresh={() => {
              localities.reload();
              shortcuts.reload();
              panels.reload();
            }}
          />
        }
      >
        <ImageBackground source={BAND} style={s.band} accessible={false}>
          <View style={s.bandShade} />
          <View style={s.bandBody}>
            <View style={s.row}>
              <Icon name="shield" size={m.tx(16)} tint={color["accent-on-photo"]} />
              <Txt
                size="small"
                weight="semibold"
                style={{ color: color["accent-on-photo"], flexShrink: 1 }}
              >
                {tr("home.band.verified")}
              </Txt>
            </View>
            <Txt size={short ? "h2" : "band"} tone="onPrimary" accessibilityRole="header">
              {/* Two even lines (the same split as the web band), never "city." alone on the second. */}
              {`${tr("home.hero.line1")}\n${tr("home.hero.line2")}`}
            </Txt>
            <Txt size="small" tone="onPrimary">
              {tr("home.band.lead")}
            </Txt>
          </View>
        </ImageBackground>

        <HomeSearch go={go} />

        <TrustTiles />

        {panels.loading && !panels.data ? (
          <StateView state="loading" />
        ) : panels.error ? (
          <StateView state="error" message={tr("search.error")} onRetry={panels.reload} />
        ) : panels.data && panels.data.length > 0 ? (
          <AvailableNow panels={panels.data} onSeeAll={() => go({})} />
        ) : null}

        {(shortcuts.data?.length ?? 0) > 0 && (
          <View style={s.section}>
            <Txt size="h2" accessibilityRole="header">
              {tr("home.shortcuts.title")}
            </Txt>
            {shortcuts.data!.map((sc) => (
              <Pressable
                key={sc.name}
                accessibilityRole="link"
                onPress={() =>
                  go(
                    sc.landmark_slug
                      ? { landmark: sc.landmark_slug }
                      : { locality: sc.locality_slug ?? "" },
                  )
                }
                style={s.shortcut}
              >
                <View style={[s.iconBox, { backgroundColor: color["surface-subtle"] }]}>
                  <Icon name={sc.icon} size={m.tx(22)} />
                </View>
                <View style={{ flex: 1 }}>
                  <Txt weight="semibold">{placeName(locale, sc)}</Txt>
                  <Txt size="small" tone="muted">
                    {sc.nearby.length
                      ? sc.nearby.map((a) => placeName(locale, a)).join(" · ")
                      : tr(`home.shortcuts.${sc.icon}`)}
                  </Txt>
                </View>
              </Pressable>
            ))}
          </View>
        )}

        <View style={s.section}>
          <Txt size="h2" accessibilityRole="header">
            {tr("home.kinds.title")}
          </Txt>
          {TILES.map((tile) => (
            <Pressable
              key={tile.kind}
              accessibilityRole="link"
              accessibilityLabel={tr(`kinds.${tile.kind}`)}
              onPress={() => go({ kind: tile.kind })}
              style={s.tile}
            >
              <Image source={tile.photo} style={s.tilePhoto} accessible={false} />
              <View style={{ flex: 1 }}>
                <Txt size="h3">{tr(`kinds.${tile.kind}`)}</Txt>
                <Txt size="small" tone="muted">
                  {tr(`home.tile.${tile.kind}`)}
                </Txt>
              </View>
            </Pressable>
          ))}
        </View>

        <View style={s.footerLinks}>
          <FooterLinks />
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

/** The search card: type tabs (icon + name, coral underline when chosen), then the fields stacked. */
function HomeSearch({ go }: { go: (params: Record<string, string>) => void }) {
  const { locale, tr } = useLocale();
  const m = useMetrics();
  const s = useS();
  const pad = m.pad;
  const [kind, setKind] = useState<Kind | "all">("all");
  const [where, setWhere] = useState("");
  const [picker, setPicker] = useState(false);
  const { city, setCity } = useCity();
  const [who, setWho] = useState<"" | "girls" | "boys">("");
  const [moveIn, setMoveIn] = useState("");
  const [budget, setBudget] = useState(-1);
  const [sheet, setSheet] = useState<"who" | "move" | "budget" | null>(null);
  const [now] = useState(() => new Date());
  const rupees = (r: number) => formatPaise(r * 100);
  const budgetLabel = (x: { min?: number; max?: number }) =>
    x.min && x.max
      ? tr("budget.range", { min: rupees(x.min), max: rupees(x.max) })
      : x.max
        ? tr("budget.under", { max: rupees(x.max) })
        : tr("budget.over", { min: rupees(x.min ?? 0) });
  const dayLabel = (d: string) => formatDate(locale, new Date(`${d}T12:00:00+05:30`));
  const submit = () => {
    const b = BUDGETS[budget];
    go(
      toParams({
        q: where.trim().slice(0, 80) || undefined,
        kind: kind === "all" ? undefined : kind,
        gender: who || undefined,
        move_in: moveIn || undefined,
        rent_min_paise: b?.min !== undefined ? b.min * 100 : undefined,
        rent_max_paise: b?.max !== undefined ? b.max * 100 : undefined,
      }),
    );
  };
  const tabs: (Kind | "all")[] = ["all", ...KINDS];

  return (
    <View style={[s.card, { marginHorizontal: pad, padding: m.md, gap: m.md }]}>
      {/* One row that scrolls sideways (fade at the edge) when the five kinds don't fit the width. */}
      <SideScroll gap={m.sm} accessibilityLabel={tr("home.search.kind")}>
        {tabs.map((k) => (
          <FilterChip
            key={k}
            radio
            selected={kind === k}
            label={k === "all" ? tr("kinds.all") : tr(`kind.${k}`)}
            icon={(tint) => <Icon name={k} size={m.tx(16)} tint={tint} />}
            onPress={() => setKind(k)}
            testID={`home-kind-${k}`}
          />
        ))}
      </SideScroll>
      <WherePicker
        open={picker}
        onClose={() => setPicker(false)}
        city={city}
        onCity={setCity}
        initial={where}
        onSubmitText={(text, c) => {
          setPicker(false);
          setWhere(text);
          setCity(c);
        }}
        onPickPlace={(p, c) => {
          setPicker(false);
          setCity(c);
          if (p.kind === "listing" && p.slug) return router.push(`/listing/${p.slug}`);
          const params = placeParams(p);
          if (params) router.push({ pathname: "/search", params: { city: c, ...params } });
        }}
      />
      <SearchBar onSearch={submit} searchLabel={tr("search")} searchTestID="home-search">
        <SearchSegment
          label={tr("home.search.where")}
          value={where}
          placeholder={tr("home.search.wherePlaceholder")}
          onPress={() => setPicker(true)}
          testID="home-where"
        />
        <SearchSegment
          chevron
          label={tr("home.search.who")}
          value={who ? tr(`who.${who}`) : tr("who.any")}
          onPress={() => setSheet("who")}
        />
        <SearchSegment
          chevron
          label={tr("home.search.moveIn")}
          value={moveIn ? dayLabel(moveIn) : tr("home.search.anyTime")}
          onPress={() => setSheet("move")}
          testID="home-move-in-field"
        />
        <SearchSegment
          chevron
          label={tr("home.search.budget")}
          value={budget >= 0 ? budgetLabel(BUDGETS[budget]!) : tr("budget.any")}
          onPress={() => setSheet("budget")}
        />
      </SearchBar>

      <Sheet open={sheet === "who"} onClose={() => setSheet(null)} title={tr("home.search.who")}>
        <Segmented
          testIDPrefix="who"
          value={who}
          onChange={(g) => {
            setWho(g);
            setSheet(null);
          }}
          options={[
            { value: "", label: tr("who.any") },
            { value: "girls", label: tr("who.girls") },
            { value: "boys", label: tr("who.boys") },
          ]}
        />
      </Sheet>
      <Sheet
        open={sheet === "move"}
        onClose={() => setSheet(null)}
        title={tr("home.search.moveIn")}
      >
        <Option
          label={tr("home.search.anyTime")}
          on={!moveIn}
          onPress={() => {
            setMoveIn("");
            setSheet(null);
          }}
        />
        <Calendar
          value={moveIn}
          onChange={(d) => {
            setMoveIn(d);
            setSheet(null);
          }}
          min={istDatePlus(now, 0)}
          quick={moveInQuickPicks(istDatePlus(now, 0))}
          testID="home-move-in"
        />
      </Sheet>
      <Sheet
        open={sheet === "budget"}
        onClose={() => setSheet(null)}
        title={tr("home.search.budget")}
      >
        <Option
          label={tr("budget.any")}
          on={budget < 0}
          onPress={() => {
            setBudget(-1);
            setSheet(null);
          }}
        />
        <RangeChips
          testIDPrefix="budget"
          options={BUDGETS.map((b) => ({ label: budgetLabel(b) }))}
          selected={budget}
          onChange={(i) => {
            setBudget(i);
            setSheet(null);
          }}
        />
      </Sheet>
    </View>
  );
}

/** "Available now near you": area tabs over cards (beds confirmed in the last 24 hours). */
function AvailableNow({
  panels,
  onSeeAll,
}: {
  panels: { area: LocalitySummary; items: Card[] }[];
  onSeeAll: () => void;
}) {
  const { locale, tr } = useLocale();
  const m = useMetrics();
  const s = useS();
  const [active, setActive] = useState(0);
  const panel = panels[Math.min(active, panels.length - 1)];
  return (
    <View style={[s.section, s.white]}>
      <Txt size="h2" accessibilityRole="header">
        {tr("home.nearYou.title")}
      </Txt>
      <Txt tone="muted">{tr("home.nearYou.sub")}</Txt>
      <SideScroll gap={m.sm} accessibilityLabel={tr("home.nearYou.areas")}>
        {panels.map(({ area }, i) => (
          <FilterChip
            key={area.slug}
            label={placeName(locale, area)}
            selected={i === active}
            onPress={() => setActive(i)}
          />
        ))}
      </SideScroll>
      <View style={{ gap: m.lg }}>
        {panel?.items.map((card) => (
          <ListingCard key={card.id} card={card} />
        ))}
      </View>
      <Button
        kind="secondary"
        label={tr("home.seeAllPlaces")}
        onPress={onSeeAll}
        style={{ marginTop: m.sm }}
      />
    </View>
  );
}

/**
 * "Why NivasGo": four icon tiles, two to a row when every word fits half a row, else one to a row, so no word
 * is ever broken inside (Telugu or Hindi at the largest text on a narrow phone). Each word is measured off screen
 * in the tile's own font, weight and text size.
 */
function TrustTiles() {
  const { locale, tr } = useLocale();
  const s = useS();
  const m = useMetrics();
  const [inner, setInner] = useState(0);
  const [words, setWords] = useState<{ key: string; w: Record<string, number> }>({
    key: "",
    w: {},
  });
  const measureKey = `${locale}:${m.tx(100)}`;
  const items = TRUST.map((x) => ({
    ...x,
    titleWords: tr(x.title).split(/\s+/).filter(Boolean),
    textWords: tr(x.text).split(/\s+/).filter(Boolean),
  }));
  const longest = words.key === measureKey ? Math.max(0, ...Object.values(words.w)) : 0;
  const side = m.tx(tokens.touchTarget) + m.sp(10);
  const cols = tileColumns(inner, m.md, side, longest);
  const tileWidth = inner > 0 ? (cols === 2 ? Math.floor((inner - m.md) / 2) : inner) : "47%";
  const measured = (id: string) => (e: LayoutChangeEvent) => {
    const w = Math.ceil(e.nativeEvent.layout.width);
    setWords((prev) =>
      prev.key === measureKey && prev.w[id] === w
        ? prev
        : { key: measureKey, w: { ...(prev.key === measureKey ? prev.w : {}), [id]: w } },
    );
  };
  return (
    <View
      style={s.trust}
      accessibilityLabel={tr("trust.label")}
      onLayout={(e) => setInner(Math.floor(e.nativeEvent.layout.width) - 2 * m.gutter)}
    >
      <View
        key={measureKey}
        style={s.measure}
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        {items.flatMap((x, i) => [
          ...x.titleWords.map((word, j) => (
            <View key={`t${i}-${j}`} onLayout={measured(`t${i}-${j}`)}>
              <Txt weight="semibold">{word}</Txt>
            </View>
          )),
          ...x.textWords.map((word, j) => (
            <View key={`x${i}-${j}`} onLayout={measured(`x${i}-${j}`)}>
              <Txt size="small">{word}</Txt>
            </View>
          )),
        ])}
      </View>
      {items.map((x) => (
        <View key={x.title} style={[s.trustItem, { width: tileWidth }]}>
          <View style={s.iconBox}>
            <Icon name={x.icon} size={m.tx(22)} tint={color.accent} />
          </View>
          <View style={{ flex: 1 }}>
            <Txt weight="semibold">{tr(x.title)}</Txt>
            <Txt size="small" tone="muted">
              {tr(x.text)}
            </Txt>
          </View>
        </View>
      ))}
    </View>
  );
}

const useS = makeStyles((m) => ({
  screen: { flex: 1, backgroundColor: color["surface-subtle"] },
  top: {
    paddingHorizontal: m.gutter,
    paddingVertical: m.sm,
    backgroundColor: color.surface,
  },
  footerLinks: { paddingHorizontal: m.gutter, paddingTop: m.xl },
  row: { flexDirection: "row", alignItems: "center", gap: m.sm },
  band: {},
  bandShade: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: color["band-mid"],
  },
  bandBody: {
    paddingHorizontal: m.gutter,
    paddingTop: m.md,
    paddingBottom: m.sp(28),
    gap: m.xs,
  },
  card: {
    marginTop: -m.lg,
    backgroundColor: color.surface,
    borderRadius: tokens.radius.panel,
    borderWidth: 1,
    borderColor: color.line,
  },
  trust: {
    flexDirection: "row",
    flexWrap: "wrap",
    paddingHorizontal: m.gutter,
    paddingTop: m.xl,
    rowGap: m.lg,
    columnGap: m.md,
  },
  trustItem: { flexDirection: "row", alignItems: "flex-start", gap: m.sp(10) },
  // Off screen, for measuring words only: each word on its own row at its natural width.
  measure: { position: "absolute", left: 0, top: 0, opacity: 0, alignItems: "flex-start" },
  iconBox: {
    width: m.tx(tokens.touchTarget),
    height: m.tx(tokens.touchTarget),
    borderRadius: tokens.radius.control,
    backgroundColor: color["accent-tint"],
    alignItems: "center",
    justifyContent: "center",
  },
  section: { paddingHorizontal: m.gutter, paddingTop: m.sp(40), gap: m.md },
  white: { backgroundColor: color.surface, marginTop: m.sp(40), paddingBottom: m.sp(40) },
  shortcut: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: m.md,
    padding: m.lg,
    borderRadius: tokens.radius.card,
    borderWidth: 1,
    borderColor: color.line,
    backgroundColor: color.surface,
  },
  tile: {
    flexDirection: "row",
    alignItems: "center",
    gap: m.lg,
    padding: m.sm,
    paddingRight: m.lg,
    borderRadius: tokens.radius.card,
    borderWidth: 1,
    borderColor: color.line,
    backgroundColor: color.surface,
  },
  tilePhoto: { width: m.tx(84), height: m.tx(84), borderRadius: tokens.radius.control },
}));
