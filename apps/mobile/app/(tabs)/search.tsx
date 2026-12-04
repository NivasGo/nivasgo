import {
  listCities,
  searchListings,
  searchPlaces,
  type ListingCard as Card,
  type Place,
} from "@nivasgo/api-client";
import { errorMessage, type MessageKey } from "@nivasgo/i18n";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { FlatList, Pressable, ScrollView, StyleSheet, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { ListingCard } from "@/ListingCard";
import { publicApi, useApi, useCity } from "@/data";
import { useLocale } from "@/locale";
import { color, font, tokens, TEXT_SCALING } from "@/theme";
import { Chip, StateView, Txt } from "@/ui";

type Sort = "relevance" | "rent" | "distance" | "updated";
const SORTS: Sort[] = ["relevance", "rent", "updated", "distance"];
type Params = {
  city?: string;
  locality?: string;
  landmark?: string;
  gender?: string;
  kind?: string;
  rent_max?: string;
  q?: string;
  focus?: string;
};

// Search results (docs/design/screens/tenant/Results.dc.html): chips for the common filters,
// suggestions while typing, endless list with cursor pages, pull to refresh.
export default function Search() {
  const { locale, tr } = useLocale();
  const params = useLocalSearchParams<Params>();
  const cityCtx = useCity();
  const city = params.city ?? cityCtx.city;
  const [text, setText] = useState(params.q ?? "");
  const [places, setPlaces] = useState<Place[]>([]);
  const [verified, setVerified] = useState(false);
  const [ac, setAc] = useState(false);
  const [food, setFood] = useState(false);
  const [sharing, setSharing] = useState<number[]>([]);
  const [sort, setSort] = useState<Sort>("relevance");
  const [items, setItems] = useState<Card[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [totals, setTotals] = useState<{ listings: number; beds: number } | null>(null);
  const [anchorName, setAnchorName] = useState<string | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error" | "more">("loading");
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  const cities = useApi(() => listCities({ client: publicApi }), "cities");
  const cityRow = cities.data?.find((c) => c.slug === city);
  const cityName = cityRow ? (locale === "te" ? cityRow.name_te : cityRow.name) : "";
  const anchored = !!(params.locality || params.landmark);
  const query = useMemo(
    () => ({
      city,
      locality: params.locality || undefined,
      landmark: params.landmark || undefined,
      gender: (["girls", "boys", "coed"].includes(params.gender ?? "")
        ? params.gender
        : undefined) as "girls" | "boys" | "coed" | undefined,
      kind: (["pg", "hostel", "coliving", "student_housing"].includes(params.kind ?? "")
        ? params.kind
        : undefined) as Card["kind"] | undefined,
      rent_max_paise: params.rent_max ? Number(params.rent_max) * 100 : undefined,
      q: params.q || undefined,
      verified_only: verified || undefined,
      ac: ac || undefined,
      food: food ? ("included" as const) : undefined,
      sharing,
      sort: sort === "distance" && !anchored ? undefined : sort,
      limit: 20,
    }),
    [
      city,
      params.locality,
      params.landmark,
      params.gender,
      params.kind,
      params.rent_max,
      params.q,
      verified,
      ac,
      food,
      sharing,
      sort,
      anchored,
    ],
  );
  const key = JSON.stringify(query);

  // First page whenever the query changes (or on retry / pull to refresh).
  useEffect(() => {
    let alive = true;
    searchListings({ client: publicApi, query }).then(
      ({ data, error: e }) => {
        if (!alive) return;
        if (!data) {
          setError((e as { code?: string })?.code ?? "network_error");
          setState("error");
          return;
        }
        setItems(data.items);
        setCursor(data.next_cursor);
        setTotals({ listings: data.total_listings, beds: data.total_available_beds });
        setAnchorName(
          data.anchor ? (locale === "te" && data.anchor.name_te) || data.anchor.name : null,
        );
        setState("ready");
      },
      () => alive && (setError("network_error"), setState("error")),
    );
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- key captures the query
  }, [key, tick, locale]);

  // Suggestions while typing (localities, landmarks, listing names).
  useEffect(() => {
    const q = text.trim();
    if (q.length < 2 || q === params.q) return;
    const timer = setTimeout(async () => {
      const { data } = await searchPlaces({ client: publicApi, query: { city, q } });
      setPlaces(data ?? []);
    }, 250);
    return () => clearTimeout(timer);
  }, [text, city, params.q]);

  const loadMore = async () => {
    if (!cursor || state !== "ready") return;
    setState("more");
    const { data } = await searchListings({ client: publicApi, query: { ...query, cursor } });
    if (data) {
      setItems((old) => [...old, ...data.items]);
      setCursor(data.next_cursor);
    }
    setState("ready");
  };

  const choose = (p: Place) => {
    setPlaces([]);
    if (p.kind === "listing" && p.slug) router.push(`/listing/${p.slug}`);
    else if (p.kind === "locality")
      router.setParams({ locality: p.slug ?? "", landmark: "", q: "" });
    else if (p.kind === "landmark")
      router.setParams({ landmark: p.slug ?? "", locality: "", q: "" });
    else router.setParams({ q: p.name, locality: "", landmark: "" });
  };

  const title = anchorName
    ? tr(
        `search.titleIn.${query.gender ?? (query.kind === "hostel" ? "hostel" : "any")}` as MessageKey,
        {
          place: anchorName,
        },
      )
    : tr("search.titleCity", { city: cityName });
  const sharingToggle = (n: number) =>
    setSharing((s) => (s.includes(n) ? s.filter((x) => x !== n) : [...s, n]));
  const availableSorts = SORTS.filter((x) => x !== "distance" || anchored);

  return (
    <SafeAreaView style={s.screen} edges={["top"]}>
      <View style={s.header}>
        <TextInput
          {...TEXT_SCALING}
          value={text}
          onChangeText={(v) => {
            setText(v);
            if (v.trim().length < 2) setPlaces([]);
          }}
          autoFocus={params.focus === "1"}
          placeholder={tr("search.box")}
          placeholderTextColor={color["ink-muted"]}
          accessibilityLabel={tr("search.box")}
          returnKeyType="search"
          onSubmitEditing={() => {
            setPlaces([]);
            router.setParams({ q: text.trim(), locality: "", landmark: "" });
          }}
          style={[font(locale, "regular", "body"), s.input]}
          maxLength={80}
        />
        {places.length > 0 && (
          <View style={s.suggestions} accessibilityRole="list">
            {places.map((p) => (
              <Pressable
                key={`${p.kind}${p.slug ?? p.ref}`}
                onPress={() => choose(p)}
                style={s.suggestion}
                accessibilityRole="button"
              >
                <Txt>{locale === "te" && p.name_te ? p.name_te : p.name}</Txt>
                <Txt size="small" tone="muted">
                  {tr(`place.${p.kind}` as MessageKey)}
                  {p.secondary ? ` · ${p.secondary}` : ""}
                </Txt>
              </Pressable>
            ))}
          </View>
        )}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={s.chips}
        >
          <Chip
            label={`${tr("sort.label")}: ${tr(`sort.${sort}`)}`}
            onPress={() =>
              setSort(
                availableSorts[(availableSorts.indexOf(sort) + 1) % availableSorts.length] ??
                  "relevance",
              )
            }
          />
          <Chip
            label={tr("filters.verifiedOnly")}
            selected={verified}
            onPress={() => setVerified(!verified)}
          />
          <Chip label={tr("room.ac")} selected={ac} onPress={() => setAc(!ac)} />
          <Chip label={tr("card.foodIncluded")} selected={food} onPress={() => setFood(!food)} />
          {[1, 2, 3].map((n) => (
            <Chip
              key={n}
              label={n === 1 ? tr("sharing.single") : tr("sharing.n", { n })}
              selected={sharing.includes(n)}
              onPress={() => sharingToggle(n)}
            />
          ))}
        </ScrollView>
      </View>
      {state === "loading" ? (
        <StateView state="loading" />
      ) : state === "error" ? (
        <StateView
          state="error"
          message={errorMessage(locale, error ?? "generic")}
          onRetry={() => {
            setState("loading");
            setTick((x) => x + 1);
          }}
        />
      ) : (
        <FlatList
          data={items}
          keyExtractor={(c) => c.id}
          renderItem={({ item }) => <ListingCard card={item} />}
          contentContainerStyle={s.list}
          ItemSeparatorComponent={() => <View style={{ height: 12 }} />}
          ListHeaderComponent={
            <View style={{ marginBottom: 8 }}>
              <Txt weight="bold" size="h3" accessibilityRole="header">
                {title}
              </Txt>
              {totals && (
                <Txt size="small" tone="muted">
                  {totals.listings === 1
                    ? tr("search.summaryOne", { beds: totals.beds })
                    : tr("search.summary", { listings: totals.listings, beds: totals.beds })}
                </Txt>
              )}
            </View>
          }
          ListEmptyComponent={
            <StateView
              state="empty"
              message={`${tr("search.empty.title")}. ${tr("search.empty.body")}`}
            />
          }
          ListFooterComponent={state === "more" ? <StateView state="loading" /> : undefined}
          onEndReached={loadMore}
          onEndReachedThreshold={0.4}
          refreshing={false}
          onRefresh={() => setTick((x) => x + 1)}
        />
      )}
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: color["surface-subtle"] },
  header: {
    backgroundColor: color.surface,
    padding: 12,
    gap: 10,
    borderBottomWidth: 1,
    borderBottomColor: color.line,
  },
  input: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: color["line-input"],
    borderRadius: tokens.radius.control,
    paddingHorizontal: 14,
    color: color.ink,
  },
  suggestions: {
    borderWidth: 1,
    borderColor: color.line,
    borderRadius: tokens.radius.control,
    backgroundColor: color.surface,
  },
  suggestion: {
    minHeight: 48,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: color.line,
  },
  chips: { gap: 8 },
  list: { padding: 16 },
});
