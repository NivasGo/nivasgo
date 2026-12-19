import {
  listCities,
  listLocalities,
  listShortcuts,
  searchListings,
  type ListingCard as Card,
  type LocalitySummary,
} from "@nivasgo/api-client";
import { formatDate, formatPaise, type MessageKey } from "@nivasgo/i18n";
import { router } from "expo-router";
import { useState } from "react";
import {
  Image,
  ImageBackground,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { placeParams, WherePicker } from "@/WherePicker";
import { SafeAreaView } from "react-native-safe-area-context";
import { Icon, type IconName } from "@/Icon";
import { ListingCard } from "@/ListingCard";
import { placeName } from "@/listing-text";
import { Logo } from "@/Logo";
import { publicApi, useApi, useCity } from "@/data";
import { useLocale } from "@/locale";
import { BUDGETS, istDatePlus, KINDS, toParams, type Kind } from "@/search-core";
import { Option, Sheet } from "@/Sheet";
import { color, tokens } from "@/theme";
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
const MOVE_IN_DAYS = [0, 7, 14, 30];

/**
 * Tenant home, following the approved web home (docs/design/screens/web/Home.dc.html, apps/web/src/app/page.tsx)
 * at phone width: the photo band; the search card (type tabs, then Where, Who's staying, Move in and Budget
 * stacked, Search); the trust strip as 2×2; "Available now near you" with area tabs (beds confirmed in the last
 * 24 hours); "Near your college or office"; the kinds of place. Every number is live; a section with nothing to
 * show is left out.
 */
export default function Home() {
  const { locale, tr } = useLocale();
  const { city, setCity } = useCity();
  const cities = useApi(() => listCities({ client: publicApi }), "cities");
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
  const current = cities.data?.find((c) => c.slug === city);
  const otherCity = (cities.data ?? []).find((c) => c.slug !== city && c.listings > 0);
  const go = (params: Record<string, string>) =>
    router.push({ pathname: "/search", params: { city, ...params } });

  return (
    <SafeAreaView style={s.screen} edges={["top"]}>
      <ScrollView
        contentContainerStyle={{ paddingBottom: 40 }}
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
        <View style={s.top}>
          <Logo />
          {current && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${tr("city.change")}: ${placeName(locale, current)}`}
              onPress={() => otherCity && setCity(otherCity.slug)}
              style={s.cityPill}
            >
              <Txt size="small" weight="medium">
                {placeName(locale, current)} ▾
              </Txt>
            </Pressable>
          )}
        </View>

        <ImageBackground source={BAND} style={s.band} accessible={false}>
          <View style={s.bandShade} />
          <View style={s.bandBody}>
            <View style={s.row}>
              <Icon name="shield" size={16} tint={color["accent-on-photo"]} />
              <Txt size="small" weight="semibold" style={{ color: color["accent-on-photo"] }}>
                {tr("home.band.verified")}
              </Txt>
            </View>
            <Txt size="band" tone="onPrimary" accessibilityRole="header">
              {tr("home.band.title")}
            </Txt>
            <Txt tone="onPrimary">{tr("home.band.lead")}</Txt>
          </View>
        </ImageBackground>

        <HomeSearch go={go} />

        <View style={s.trust} accessibilityLabel={tr("trust.label")}>
          {TRUST.map((x) => (
            <View key={x.title} style={s.trustItem}>
              <View style={s.iconBox}>
                <Icon name={x.icon} size={22} tint={color.accent} />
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
                  <Icon name={sc.icon} size={22} />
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
      </ScrollView>
    </SafeAreaView>
  );
}

/** The search card: type tabs (icon + name, coral underline when chosen), then the fields stacked. */
function HomeSearch({ go }: { go: (params: Record<string, string>) => void }) {
  const { locale, tr } = useLocale();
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
    <View style={s.card}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={s.tabs}
        accessibilityRole="radiogroup"
        accessibilityLabel={tr("home.search.kind")}
      >
        {tabs.map((k) => {
          const on = kind === k;
          return (
            <Pressable
              key={k}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
              onPress={() => setKind(k)}
              style={[s.tab, on && s.tabOn]}
              testID={`home-kind-${k}`}
            >
              <Icon name={k} size={18} tint={on ? color.ink : color["ink-muted"]} />
              <Txt weight="semibold" tone={on ? "ink" : "muted"}>
                {k === "all" ? tr("kinds.all") : tr(`kind.${k}`)}
              </Txt>
            </Pressable>
          );
        })}
      </ScrollView>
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
      <View style={s.fields}>
        <View style={s.field}>
          <Txt size="label" tone="muted">
            {tr("home.search.where")}
          </Txt>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={tr("home.search.where")}
            onPress={() => setPicker(true)}
            style={s.input}
            testID="home-where"
          >
            <Txt tone={where ? "ink" : "muted"} numberOfLines={1}>
              {where || tr("home.search.wherePlaceholder")}
            </Txt>
          </Pressable>
        </View>
        <PickField
          label={tr("home.search.who")}
          value={who ? tr(`who.${who}`) : tr("who.any")}
          onPress={() => setSheet("who")}
        />
        <PickField
          label={tr("home.search.moveIn")}
          value={moveIn ? dayLabel(moveIn) : tr("home.search.anyTime")}
          onPress={() => setSheet("move")}
        />
        <PickField
          label={tr("home.search.budget")}
          value={budget >= 0 ? budgetLabel(BUDGETS[budget]!) : tr("budget.any")}
          onPress={() => setSheet("budget")}
        />
        <Pressable
          accessibilityRole="button"
          onPress={submit}
          style={s.searchButton}
          testID="home-search"
        >
          <Icon name="search" size={18} tint={color.surface} />
          <Txt weight="semibold" tone="onPrimary">
            {tr("search")}
          </Txt>
        </Pressable>
      </View>

      <Sheet open={sheet === "who"} onClose={() => setSheet(null)} title={tr("home.search.who")}>
        {(["", "girls", "boys"] as const).map((g) => (
          <Option
            key={g || "any"}
            label={g ? tr(`who.${g}`) : tr("who.any")}
            on={who === g}
            onPress={() => {
              setWho(g);
              setSheet(null);
            }}
          />
        ))}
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
        {MOVE_IN_DAYS.map((n) => {
          const d = istDatePlus(now, n);
          return (
            <Option
              key={d}
              label={dayLabel(d)}
              on={moveIn === d}
              onPress={() => {
                setMoveIn(d);
                setSheet(null);
              }}
            />
          );
        })}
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
        {BUDGETS.map((b, i) => (
          <Option
            key={i}
            label={budgetLabel(b)}
            on={budget === i}
            onPress={() => {
              setBudget(i);
              setSheet(null);
            }}
          />
        ))}
      </Sheet>
    </View>
  );
}

/** A bordered field that opens a sheet of choices (a select on the web). */
function PickField({
  label,
  value,
  onPress,
}: {
  label: string;
  value: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label}: ${value}`}
      onPress={onPress}
      style={[s.field, s.pick]}
    >
      <View style={{ flex: 1 }}>
        <Txt size="label" tone="muted">
          {label}
        </Txt>
        <Txt size="value" numberOfLines={1}>
          {value}
        </Txt>
      </View>
      <Txt tone="muted">▾</Txt>
    </Pressable>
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
  const [active, setActive] = useState(0);
  const panel = panels[Math.min(active, panels.length - 1)];
  return (
    <View style={[s.section, s.white]}>
      <Txt size="h2" accessibilityRole="header">
        {tr("home.nearYou.title")}
      </Txt>
      <Txt tone="muted">{tr("home.nearYou.sub")}</Txt>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={s.areaTabs}
        accessibilityRole="tablist"
        accessibilityLabel={tr("home.nearYou.areas")}
      >
        {panels.map(({ area }, i) => {
          const on = i === active;
          return (
            <Pressable
              key={area.slug}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
              onPress={() => setActive(i)}
              style={[s.areaTab, on && s.areaTabOn]}
            >
              <Txt weight="semibold" tone={on ? "onPrimary" : "ink"}>
                {placeName(locale, area)}
              </Txt>
            </Pressable>
          );
        })}
      </ScrollView>
      <View style={{ gap: 16 }}>
        {panel?.items.map((card) => (
          <ListingCard key={card.id} card={card} />
        ))}
      </View>
      <Button
        kind="secondary"
        label={tr("home.seeAllPlaces")}
        onPress={onSeeAll}
        style={{ marginTop: 8 }}
      />
    </View>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: color["surface-subtle"] },
  top: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: tokens.layout.gutterMobile,
    paddingVertical: 8,
    backgroundColor: color.surface,
  },
  cityPill: {
    minHeight: tokens.touchTarget,
    paddingHorizontal: 14,
    justifyContent: "center",
    borderRadius: tokens.radius.chip,
    borderWidth: 1,
    borderColor: color.line,
  },
  row: { flexDirection: "row", alignItems: "center", gap: 8 },
  band: { minHeight: 240 },
  bandShade: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: color["band-mid"],
  },
  bandBody: {
    paddingHorizontal: tokens.layout.gutterMobile,
    paddingTop: 24,
    paddingBottom: 40,
    gap: 8,
  },
  card: {
    marginHorizontal: tokens.layout.gutterMobile,
    marginTop: -16,
    backgroundColor: color.surface,
    borderRadius: tokens.radius.search,
    borderWidth: 1,
    borderColor: color.line,
    overflow: "hidden",
  },
  tabs: { paddingHorizontal: 12, gap: 4 },
  tab: {
    minHeight: 48,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    borderBottomWidth: 3,
    borderBottomColor: "transparent",
  },
  tabOn: { borderBottomColor: color.accent },
  fields: {
    padding: 16,
    gap: 12,
    borderTopWidth: 1,
    borderTopColor: color.line,
  },
  field: {
    minHeight: 56,
    borderWidth: 1,
    borderColor: color["line-input"],
    borderRadius: tokens.radius.control,
    paddingHorizontal: 14,
    paddingVertical: 6,
    justifyContent: "center",
  },
  pick: { flexDirection: "row", alignItems: "center", gap: 8 },
  input: { color: color.ink, padding: 0, minHeight: 28 },
  searchButton: {
    minHeight: 56,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    borderRadius: tokens.radius.control,
    backgroundColor: color.ink,
  },
  trust: {
    flexDirection: "row",
    flexWrap: "wrap",
    paddingHorizontal: tokens.layout.gutterMobile,
    paddingTop: 24,
    rowGap: 16,
    columnGap: 12,
  },
  trustItem: { width: "47%", flexDirection: "row", alignItems: "flex-start", gap: 10 },
  iconBox: {
    width: 44,
    height: 44,
    borderRadius: tokens.radius.control,
    backgroundColor: color["accent-tint"],
    alignItems: "center",
    justifyContent: "center",
  },
  section: { paddingHorizontal: tokens.layout.gutterMobile, paddingTop: 40, gap: 12 },
  white: { backgroundColor: color.surface, marginTop: 40, paddingBottom: 40 },
  areaTabs: { gap: 8, paddingVertical: 4 },
  areaTab: {
    minHeight: tokens.touchTarget,
    paddingHorizontal: 16,
    justifyContent: "center",
    borderRadius: tokens.radius.chip,
    borderWidth: 1,
    borderColor: color["line-input"],
    backgroundColor: color.surface,
  },
  areaTabOn: { backgroundColor: color.ink, borderColor: color.ink },
  shortcut: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 12,
    padding: 16,
    borderRadius: tokens.radius.card,
    borderWidth: 1,
    borderColor: color.line,
    backgroundColor: color.surface,
  },
  tile: {
    flexDirection: "row",
    alignItems: "center",
    gap: 16,
    padding: 8,
    paddingRight: 16,
    borderRadius: tokens.radius.card,
    borderWidth: 1,
    borderColor: color.line,
    backgroundColor: color.surface,
  },
  tilePhoto: { width: 84, height: 84, borderRadius: tokens.radius.control },
});
