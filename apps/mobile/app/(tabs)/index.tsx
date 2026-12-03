import { listCities, listLocalities, searchListings } from "@nivasgo/api-client";
import { router } from "expo-router";
import { FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { ListingCard } from "@/ListingCard";
import { publicApi, useApi, useCity } from "@/data";
import { useLocale } from "@/locale";
import { color } from "@/theme";
import { Chip, StateView, Txt } from "@/ui";

// Tenant home (docs/design/screens/Main.dc.html).
export default function Home() {
  const { locale, tr } = useLocale();
  const { city, setCity } = useCity();
  const cities = useApi(() => listCities({ client: publicApi }), "cities");
  const near = useApi(
    () => searchListings({ client: publicApi, query: { city, limit: 8 } }),
    `near:${city}`,
  );
  const localities = useApi(
    () => listLocalities({ client: publicApi, path: { city } }),
    `loc:${city}`,
  );
  const current = cities.data?.find((c) => c.slug === city);
  const name = (x: { name: string; name_te?: string | null }) =>
    locale === "te" && x.name_te ? x.name_te : x.name;
  const go = (params: Record<string, string>) =>
    router.push({ pathname: "/search", params: { city, ...params } });

  return (
    <SafeAreaView style={s.screen} edges={["top"]}>
      <ScrollView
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
        <View style={s.header}>
          <Txt size="small" tone="muted">
            {tr("city.label")}
          </Txt>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={s.chips}
          >
            {(cities.data ?? []).map((c) => (
              <Chip
                key={c.slug}
                label={name(c)}
                selected={c.slug === city}
                onPress={() => setCity(c.slug)}
              />
            ))}
          </ScrollView>
          <Pressable
            accessibilityRole="search"
            accessibilityLabel={tr("search.box")}
            onPress={() => router.push({ pathname: "/search", params: { city, focus: "1" } })}
            style={s.searchBar}
          >
            <Txt tone="muted">{tr("home.searchPlaceholder")}</Txt>
          </Pressable>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={s.chips}
          >
            <Chip label={tr("audience.girls")} onPress={() => go({ gender: "girls" })} />
            <Chip label={tr("audience.boys")} onPress={() => go({ gender: "boys" })} />
            <Chip label={tr("audience.coed")} onPress={() => go({ kind: "coliving" })} />
            <Chip
              label={tr("budget.under", { max: "₹7,000" })}
              onPress={() => go({ rent_max: "7000" })}
            />
          </ScrollView>
        </View>

        <View style={s.section}>
          <View style={s.sectionHead}>
            <Txt weight="bold" size="h3" accessibilityRole="header">
              {tr("home.bedsIn", { city: current ? name(current) : "" })}
            </Txt>
            {!!near.data?.total_listings && (
              <Pressable accessibilityRole="link" onPress={() => go({})} style={s.link}>
                <Txt weight="semibold" tone="primary">
                  {tr("home.seeAll", { count: near.data.total_listings })}
                </Txt>
              </Pressable>
            )}
          </View>
          {near.loading && !near.data ? (
            <StateView state="loading" />
          ) : near.error ? (
            <StateView state="error" message={tr("search.error")} onRetry={near.reload} />
          ) : near.data?.items.length ? (
            <FlatList
              horizontal
              data={near.data.items}
              keyExtractor={(c) => c.id}
              renderItem={({ item }) => <ListingCard card={item} compact />}
              ItemSeparatorComponent={() => <View style={{ width: 12 }} />}
              contentContainerStyle={{ paddingHorizontal: 16 }}
              showsHorizontalScrollIndicator={false}
            />
          ) : (
            <StateView
              state="empty"
              message={tr("home.noListings", { city: current ? name(current) : "" })}
            />
          )}
        </View>

        <View style={[s.section, { paddingHorizontal: 16 }]}>
          <Txt weight="bold" size="h3" accessibilityRole="header">
            {tr("home.popularLocalities")}
          </Txt>
          <View style={s.grid}>
            {(localities.data ?? []).slice(0, 8).map((l) => (
              <Pressable
                key={l.slug}
                accessibilityRole="link"
                onPress={() => go({ locality: l.slug })}
                style={s.tile}
              >
                <Txt weight="semibold">{name(l)}</Txt>
                <Txt size="small" tone="muted">
                  {l.listings === 0
                    ? tr("home.pgCountNone")
                    : l.listings === 1
                      ? tr("home.pgCountOne")
                      : tr("home.pgCount", { count: l.listings })}
                </Txt>
              </Pressable>
            ))}
          </View>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: color["surface-subtle"] },
  header: {
    backgroundColor: color.surface,
    padding: 16,
    gap: 10,
    borderBottomWidth: 1,
    borderBottomColor: color.line,
  },
  chips: { gap: 8 },
  searchBar: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: color["line-input"],
    borderRadius: 10,
    paddingHorizontal: 14,
    justifyContent: "center",
    backgroundColor: color.surface,
  },
  section: { paddingVertical: 16, gap: 12 },
  sectionHead: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 16,
  },
  link: { minHeight: 44, justifyContent: "center" },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  tile: {
    width: "48%",
    minHeight: 56,
    padding: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: color.line,
    backgroundColor: color.surface,
  },
});
