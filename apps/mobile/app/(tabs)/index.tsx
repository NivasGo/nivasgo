import { listCities, listLocalities, searchListings } from "@nivasgo/api-client";
import type { MessageKey } from "@nivasgo/i18n";
import { router } from "expo-router";
import { useState } from "react";
import {
  ImageBackground,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { ListingCard } from "@/ListingCard";
import { Logo } from "@/Logo";
import { publicApi, useApi, useCity } from "@/data";
import { useLocale } from "@/locale";
import { color, tokens } from "@/theme";
import { StateView, Txt } from "@/ui";

type Kind = "pg" | "hostel" | "coliving" | "student_housing";
const KINDS: Kind[] = ["pg", "hostel", "coliving", "student_housing"];
// docs/design/photos through app/photos.py (apps/api/scripts/site_photos.py). No people.
const HERO = require("../../assets/site/room-two-beds-rug.webp");
const TILES: { kind: Kind; photo: number; sub: MessageKey }[] = [
  { kind: "pg", photo: require("../../assets/site/room-green-two-beds.webp"), sub: "home.tile.pg" },
  {
    kind: "hostel",
    photo: require("../../assets/site/room-bunks-window.webp"),
    sub: "home.tile.hostel",
  },
  {
    kind: "coliving",
    photo: require("../../assets/site/desk-laptop.webp"),
    sub: "home.tile.coliving",
  },
  {
    kind: "student_housing",
    photo: require("../../assets/site/room-desk-bright.webp"),
    sub: "home.tile.student_housing",
  },
];

/**
 * Tenant home, as on the web (section 7): hero with type chips and the search bar, the kinds of place,
 * places available now near the busiest area. Nothing empty is shown.
 */
export default function Home() {
  const { locale, tr } = useLocale();
  const { city, setCity } = useCity();
  const [kind, setKind] = useState<Kind | "all">("all");
  const cities = useApi(() => listCities({ client: publicApi }), "cities");
  const localities = useApi(
    () => listLocalities({ client: publicApi, path: { city } }),
    `loc:${city}`,
  );
  const area = [...(localities.data ?? [])]
    .filter((l) => l.available_beds > 0)
    .sort((a, b) => b.available_beds - a.available_beds)[0];
  const near = useApi(
    () =>
      searchListings({
        client: publicApi,
        query: { city, limit: 3, ...(area ? { locality: area.slug } : {}) },
      }),
    `near:${city}:${area?.slug ?? ""}`,
  );
  const current = cities.data?.find((c) => c.slug === city);
  const name = (x: { name: string; name_te?: string | null }) =>
    locale === "te" && x.name_te ? x.name_te : x.name;
  const go = (params: Record<string, string>) =>
    router.push({ pathname: "/search", params: { city, ...params } });
  const kindParam: Record<string, string> = kind === "all" ? {} : { kind };
  const otherCity = (cities.data ?? []).find((c) => c.slug !== city && c.listings > 0);

  return (
    <SafeAreaView style={s.screen} edges={["top"]}>
      <ScrollView
        contentContainerStyle={{ paddingBottom: 32 }}
        refreshControl={
          <RefreshControl
            refreshing={near.loading && !!near.data}
            onRefresh={() => {
              near.reload();
              localities.reload();
            }}
          />
        }
      >
        <View style={s.top}>
          <Logo />
          {current && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${tr("city.change")}: ${name(current)}`}
              onPress={() => otherCity && setCity(otherCity.slug)}
              style={s.cityPill}
            >
              <Txt size="small" weight="medium">
                {name(current)} ▾
              </Txt>
            </Pressable>
          )}
        </View>

        <ImageBackground
          source={HERO}
          style={s.hero}
          imageStyle={{ borderRadius: tokens.radius.hero }}
          accessible={false}
        >
          <View style={s.heroShade} />
          <View style={s.heroBody}>
            <Txt size="display" tone="onPrimary" accessibilityRole="header">
              {`${tr("home.hero.line1")}\n${tr("home.hero.line2")}`}
            </Txt>
            <Txt tone="onPrimary">{tr("home.hero.lead")}</Txt>
            <View style={s.chips} accessibilityRole="radiogroup">
              {(["all", ...KINDS] as const).map((k) => {
                const on = kind === k;
                return (
                  <Pressable
                    key={k}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: on }}
                    onPress={() => setKind(k)}
                    style={[s.chip, on ? s.chipOn : s.chipOff]}
                  >
                    <Txt size="label" tone={on ? "ink" : "onPrimary"}>
                      {k === "all" ? tr("kinds.all") : tr(`kind.${k}`)}
                    </Txt>
                  </Pressable>
                );
              })}
            </View>
            <Pressable
              accessibilityRole="search"
              accessibilityLabel={tr("home.search.where")}
              onPress={() => go({ ...kindParam, focus: "1" })}
              style={s.searchBar}
            >
              <View style={{ flex: 1 }}>
                <Txt size="label">{tr("home.search.where")}</Txt>
                <Txt tone="muted" numberOfLines={1}>
                  {tr("home.search.wherePlaceholder")}
                </Txt>
              </View>
              <View style={s.searchButton}>
                <Txt weight="semibold" tone="onPrimary">
                  {tr("search")}
                </Txt>
              </View>
            </Pressable>
          </View>
        </ImageBackground>

        <View style={s.section}>
          <Txt size="h2" accessibilityRole="header">
            {tr("home.kinds.title")}
          </Txt>
          <Txt tone="muted">{tr("home.kinds.sub")}</Txt>
          <View style={s.grid}>
            {TILES.map((tile) => (
              <Pressable
                key={tile.kind}
                accessibilityRole="link"
                accessibilityLabel={tr(`kinds.${tile.kind}`)}
                onPress={() => go({ kind: tile.kind })}
                style={s.tileWrap}
              >
                <ImageBackground
                  source={tile.photo}
                  style={s.tile}
                  imageStyle={{ borderRadius: tokens.radius.photo }}
                >
                  <View style={s.tileShade} />
                  <Txt size="h3" tone="onPrimary">
                    {tr(`kinds.${tile.kind}`)}
                  </Txt>
                  <Txt size="small" tone="onPrimary" numberOfLines={2}>
                    {tr(tile.sub)}
                  </Txt>
                </ImageBackground>
              </Pressable>
            ))}
          </View>
        </View>

        {near.loading && !near.data ? (
          <StateView state="loading" />
        ) : near.error ? (
          <StateView state="error" message={tr("search.error")} onRetry={near.reload} />
        ) : near.data?.items.length ? (
          <View style={s.section}>
            <Txt size="h2" accessibilityRole="header">
              {tr("home.availableNear", {
                area: area ? name(area) : current ? name(current) : "",
              })}
            </Txt>
            <Txt tone="muted">{tr("home.availableSub")}</Txt>
            <View style={{ gap: 28, marginTop: 8 }}>
              {near.data.items.map((item) => (
                <ListingCard key={item.id} card={item} />
              ))}
            </View>
            <Pressable accessibilityRole="link" onPress={() => go({})} style={s.outline}>
              <Txt weight="semibold">{tr("home.seeAllPlaces")}</Txt>
            </Pressable>
          </View>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: color.surface },
  top: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: tokens.layout.gutterMobile,
    paddingVertical: 12,
  },
  cityPill: {
    minHeight: tokens.touchTarget,
    paddingHorizontal: 14,
    justifyContent: "center",
    borderRadius: tokens.radius.chip,
    borderWidth: 1,
    borderColor: color.line,
  },
  hero: {
    marginHorizontal: tokens.layout.gutterMobile,
    minHeight: 520,
    justifyContent: "flex-end",
  },
  heroShade: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    borderRadius: tokens.radius.hero,
    backgroundColor: color["overlay-strong"],
  },
  heroBody: { padding: 20, gap: 14 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: {
    minHeight: 40,
    paddingHorizontal: 14,
    borderRadius: tokens.radius.chip,
    borderWidth: 1,
    justifyContent: "center",
  },
  chipOn: { backgroundColor: color.surface, borderColor: color.surface },
  chipOff: { backgroundColor: color.scrim, borderColor: color["on-ink-border"] },
  searchBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: color.surface,
    borderRadius: tokens.radius.panel,
    padding: 12,
    paddingLeft: 18,
  },
  searchButton: {
    minHeight: tokens.touchTarget,
    paddingHorizontal: 18,
    borderRadius: tokens.radius.chip,
    backgroundColor: color.ink,
    justifyContent: "center",
  },
  section: { paddingHorizontal: tokens.layout.gutterMobile, paddingTop: 40, gap: 6 },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 12, marginTop: 12 },
  tileWrap: { width: "48%" },
  tile: { height: 180, justifyContent: "flex-end", padding: 14, gap: 2 },
  tileShade: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    borderRadius: tokens.radius.photo,
    backgroundColor: color.scrim,
  },
  outline: {
    marginTop: 20,
    minHeight: 48,
    borderRadius: tokens.radius.chip,
    borderWidth: 1,
    borderColor: color["line-input"],
    alignItems: "center",
    justifyContent: "center",
  },
});
