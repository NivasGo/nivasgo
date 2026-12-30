import {
  listCities,
  searchListings,
  searchPlaces,
  type ListingCard as Card,
  type Place,
} from "@nivasgo/api-client";
import { errorMessage, formatPaise, searchSummaryLine, type MessageKey } from "@nivasgo/i18n";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { FlatList, Pressable, TextInput, useWindowDimensions, View } from "react-native";
import { Calendar } from "@/DatePicker";
import { istToday, moveInQuickPicks } from "@/date-core";
import { PlaceRow } from "@/PlaceRow";
import { SafeAreaView } from "react-native-safe-area-context";
import { DistanceFrom, type From } from "@/DistanceFrom";
import { ResultCard } from "@/ListingCard";
import { SideScroll } from "@/SideScroll";
import { FilterChip } from "@/FilterChip";
import { Icon } from "@/Icon";
import { SearchBar, SearchSegment } from "@/SearchBar";
import { joinPhrases } from "@/layout-core";
import { placeName } from "@/listing-text";
import { publicApi, useApi, useCity } from "@/data";
import { useLocale } from "@/locale";
import {
  AMENITY_FILTERS,
  BUDGETS,
  currentBudget,
  hasDistanceFrom,
  KINDS,
  moreFilterCount,
  replaceParams,
  toApiQuery,
  type Params,
  type SearchQuery,
} from "@/search-core";
import { Option, RangeChips, Sheet } from "@/Sheet";
import { color, makeStyles, tokens, TEXT_SCALING, useMetrics, useType } from "@/theme";
import { Button, StateView, Txt } from "@/ui";

type Sort = NonNullable<SearchQuery["sort"]>;
const SORTS: Sort[] = ["relevance", "rent", "updated", "rating", "distance"];
type ChipSheet = "kind" | "who" | "budget" | "room" | "food" | "move" | "sort" | "more" | null;

/**
 * Search results, following the approved web search (docs/design/screens/web/Search.dc.html,
 * apps/web/src/components/SearchResults.tsx) at phone width: the search box with suggestions; a row of filter
 * chips (Type, Who, Budget, Room, Food, Move in), each opening a sheet of choices, and "More filters" (a bottom
 * sheet: verified only, amenities); the title and counts; "Distance from" and Sort; result cards as on the web;
 * endless list with cursor pages, pull to refresh. The filters live in the route params (as the web's URL).
 * The chips are collapsed behind one "Filters · N" button, so the results are what the phone shows first; picking
 * from a chip's sheet collapses them again.
 */
export default function Search() {
  const { locale, tr } = useLocale();
  const m = useMetrics();
  const s = useS();
  const pad = m.pad;
  const type = useType();
  const params = useLocalSearchParams<Params>();
  const cityCtx = useCity();
  const key = JSON.stringify(params);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- key captures the params
  const query = useMemo(() => toApiQuery(params, cityCtx.city), [key, cityCtx.city]);
  const qKey = JSON.stringify(query);
  const [text, setText] = useState(query.q ?? "");
  // A new search from home or a chip replaces the typed text (state adjusted while rendering, not in an effect).
  const [seenQ, setSeenQ] = useState(query.q);
  if (seenQ !== query.q) {
    setSeenQ(query.q);
    setText(query.q ?? "");
  }
  const [places, setPlaces] = useState<Place[]>([]);
  const [items, setItems] = useState<Card[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [page, setPage] = useState<{
    listings: number;
    beds: number;
    anchor: string | null;
    from: string | null;
    cardFrom: string | null;
  } | null>(null);
  const [state, setState] = useState<"ready" | "error" | "more">("ready");
  const [doneKey, setDoneKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const fetchKey = `${qKey}|${tick}|${locale}`;
  const loading = doneKey !== fetchKey;
  const [sheet, setSheet] = useState<ChipSheet>(null);
  // The search form is one line ("Hyderabad · Anyone · Any time · Any budget") that opens the box on a tap.
  const [editing, setEditing] = useState(params.focus === "1");

  const cities = useApi(() => listCities({ client: publicApi }), "cities");
  const cityRow = cities.data?.find((c) => c.slug === query.city);
  const cityName = cityRow ? (locale === "te" ? cityRow.name_te : cityRow.name) : "";

  /** Apply a change to the filters (a new first page), as the web's links do. */
  const apply = (over: Partial<SearchQuery>) =>
    router.setParams(replaceParams({ ...query, ...over, cursor: undefined }));

  // First page whenever the query changes (or on retry / pull to refresh).
  useEffect(() => {
    let alive = true;
    searchListings({ client: publicApi, query }).then(
      ({ data, error: e }) => {
        if (!alive) return;
        if (!data) {
          setError((e as { code?: string })?.code ?? "network_error");
          setState("error");
          setDoneKey(fetchKey);
          return;
        }
        setItems(data.items);
        setCursor(data.next_cursor);
        setPage({
          listings: data.total_listings,
          beds: data.total_available_beds,
          anchor: data.anchor ? placeName(locale, data.anchor) : null,
          from: data.distance_from ? placeName(locale, data.distance_from) : null,
          // Every card's distance is from one place: the "Distance from" place, else the place searched.
          cardFrom: data.distance_from
            ? placeName(locale, data.distance_from)
            : data.anchor && data.anchor.kind !== "near"
              ? placeName(locale, data.anchor)
              : null,
        });
        setState("ready");
        setDoneKey(fetchKey);
      },
      () => alive && (setError("network_error"), setState("error"), setDoneKey(fetchKey)),
    );
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fetchKey captures the query
  }, [fetchKey]);

  // Suggestions while typing (localities, landmarks, listing names).
  useEffect(() => {
    const q = text.trim();
    if (q.length < 2 || q === query.q) return;
    const timer = setTimeout(async () => {
      const { data } = await searchPlaces({ client: publicApi, query: { city: query.city, q } });
      setPlaces(data ?? []);
    }, 250);
    return () => clearTimeout(timer);
  }, [text, query.city, query.q]);

  const loadMore = async () => {
    if (!cursor || loading || state !== "ready") return;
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
    setEditing(false);
    if (p.kind === "listing" && p.slug) router.push(`/listing/${p.slug}`);
    else if (p.kind === "locality") apply({ locality: p.slug, landmark: undefined, q: undefined });
    else if (p.kind === "landmark") apply({ landmark: p.slug, locality: undefined, q: undefined });
    else apply({ q: p.name, locality: undefined, landmark: undefined });
  };

  const rupees = (r: number) => formatPaise(r * 100);
  const budgetLabel = (x: { min?: number; max?: number }) =>
    x.min && x.max
      ? tr("budget.range", { min: rupees(x.min), max: rupees(x.max) })
      : x.max
        ? tr("budget.under", { max: rupees(x.max) })
        : tr("budget.over", { min: rupees(x.min ?? 0) });
  const budget = currentBudget(query);
  const sharing = query.sharing ?? [];
  const roomCount = sharing.length + (query.ac ? 1 : 0) + (query.attached_bath ? 1 : 0);
  const anchored = !!(query.locality || query.landmark) || hasDistanceFrom(query);
  const sorts = SORTS.filter((x) => x !== "distance" || anchored);
  const more = moreFilterCount(query);

  const typeLabel = query.kind ? tr(`kinds.${query.kind}`) : tr("kinds.any");
  const title = page?.anchor
    ? tr(`search.heading.${query.gender ?? "any"}` as MessageKey, {
        type: typeLabel,
        place: page.anchor,
      })
    : query.q
      ? `“${query.q}”`
      : tr(`search.heading.${query.gender ?? "any"}` as MessageKey, {
          type: typeLabel,
          place: cityName,
        });

  const summary = page
    ? page.listings === 1
      ? tr("search.summaryOne", { beds: page.beds })
      : tr("search.summary", { listings: page.listings, beds: page.beds })
    : "";
  // The heading may wrap between words; the count's phrases never split ("73 beds available" stays together).
  const lead = cityName && !title.includes(cityName) ? `${cityName} · ${title}` : title;

  const setFrom = (from: From | null) =>
    apply({
      from_locality: from?.from_locality ?? undefined,
      from_landmark: from?.from_landmark ?? undefined,
      from_lat: from?.from_lat ?? undefined,
      from_lng: from?.from_lng ?? undefined,
      from_name: from?.from_name ?? undefined,
      sort: from ? "distance" : query.sort === "distance" ? undefined : query.sort,
    });

  const summaryLine = searchSummaryLine(locale, {
    place: page?.anchor ?? query.q ?? cityName,
    gender: query.gender,
    moveIn: query.move_in,
    rentMinPaise: query.rent_min_paise,
    rentMaxPaise: query.rent_max_paise,
  });
  const fromName = page?.from ?? null;
  const distanceFrom = (
    <DistanceFrom city={query.city} current={query} fromName={fromName} onChange={setFrom} />
  );

  return (
    <SafeAreaView style={s.screen} edges={["left", "right"]}>
      <View style={[s.header, { paddingHorizontal: pad, paddingVertical: m.sm, gap: m.sm }]}>
        {editing ? (
          /* The same search bar as the home page, with just its Where segment: type, or pick a suggestion. A tap
            selects the whole query (the box is narrow, so a tap would otherwise land mid-word). No autocorrect:
            place names aren't dictionary words. */
          <SearchBar testID="search-bar">
            <SearchSegment label={tr("home.search.where")}>
              <TextInput
                {...TEXT_SCALING}
                value={text}
                selectTextOnFocus
                autoCorrect={false}
                autoComplete="off"
                onChangeText={(v) => {
                  setText(v);
                  if (v.trim().length < 2) setPlaces([]);
                }}
                autoFocus
                placeholder={tr("search.boxShort")}
                placeholderTextColor={color["ink-muted"]}
                accessibilityLabel={tr("search.box")}
                returnKeyType="search"
                onSubmitEditing={(e) => {
                  const q = e.nativeEvent.text.trim();
                  setText(q);
                  setPlaces([]);
                  setEditing(false);
                  apply({ q: q || undefined, locality: undefined, landmark: undefined });
                }}
                // No fixed line height in a text field: Android clips Telugu vowel signs at the top when the font is large.
                style={[type(locale, "regular", "value"), { lineHeight: undefined }, s.input]}
                maxLength={80}
                testID="search-box"
              />
            </SearchSegment>
          </SearchBar>
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${lead}. ${summary}. ${summaryLine}. ${tr("search.edit")}`}
            onPress={() => setEditing(true)}
            style={[s.summary, { minHeight: m.field, paddingHorizontal: m.md, gap: m.sm }]}
            testID="search-summary"
          >
            <Icon name="search" size={m.tx(18)} />
            {/* The folded bar is the page heading: what is searched, then the count (and any set filters). */}
            <View style={s.grow}>
              <Txt size="small" weight="semibold" testID="search-heading">
                {lead}
              </Txt>
              {summary ? (
                <Txt size="label" tone="muted">
                  {joinPhrases(summary.split(" · "))}
                </Txt>
              ) : null}
            </View>
            <Txt size="small" weight="semibold">
              {tr("search.edit")}
            </Txt>
          </Pressable>
        )}
        {places.length > 0 && (
          <View style={s.suggestions} accessibilityRole="list">
            {places.map((p) => (
              <PlaceRow key={`${p.kind}${p.slug ?? p.ref}`} place={p} q={text} onPick={choose} />
            ))}
          </View>
        )}
        {/* One row of chips that scrolls sideways (fade at the edge), each opening a sheet: nothing is hidden behind a toggle. */}
        <SideScroll gap={m.sm} accessibilityLabel={tr("chip.label")} testID="chip-row">
          <FilterChip
            chevron
            label={tr("filters.type")}
            count={query.kind ? 1 : 0}
            onPress={() => setSheet("kind")}
            testID="chip-type"
          />
          <FilterChip
            chevron
            label={tr("chip.who")}
            count={query.gender ? 1 : 0}
            onPress={() => setSheet("who")}
          />
          <FilterChip
            chevron
            label={tr("chip.budget")}
            count={query.rent_min_paise || query.rent_max_paise ? 1 : 0}
            onPress={() => setSheet("budget")}
          />
          <FilterChip
            chevron
            label={tr("filters.room")}
            count={roomCount}
            onPress={() => setSheet("room")}
          />
          <FilterChip
            chevron
            label={tr("filters.food")}
            count={query.food || query.veg_only ? 1 : 0}
            onPress={() => setSheet("food")}
          />
          <FilterChip
            chevron
            label={tr("chip.moveIn")}
            count={query.move_in ? 1 : 0}
            onPress={() => setSheet("move")}
          />
          {!fromName && distanceFrom}
          <FilterChip
            chevron
            label={`${tr("sort.short")}: ${tr(`sort.chip.${query.sort ?? "relevance"}` as MessageKey)}`}
            accessibilityLabel={tr("sort.label")}
            onPress={() => setSheet("sort")}
          />
          <FilterChip
            secondary
            label={tr("chip.more")}
            count={more}
            onPress={() => setSheet("more")}
            icon={(tint) => <Icon name="sliders" size={m.tx(14)} tint={tint} />}
            testID="chip-more"
          />
        </SideScroll>
        {/* A chosen place gets its own row so its Save and remove buttons are never hidden off the side. */}
        {fromName && <View style={{ flexDirection: "row" }}>{distanceFrom}</View>}
      </View>

      {loading ? (
        <StateView state="loading" />
      ) : state === "error" ? (
        <StateView
          state="error"
          message={errorMessage(locale, error ?? "generic")}
          onRetry={() => setTick((x) => x + 1)}
        />
      ) : (
        <FlatList
          data={items}
          keyExtractor={(c) => c.id}
          renderItem={({ item }) => <ResultCard card={item} fromName={page?.cardFrom} />}
          contentContainerStyle={[
            s.list,
            { padding: pad, paddingTop: Math.round(pad / 2), paddingBottom: pad * 2 },
          ]}
          ItemSeparatorComponent={() => <View style={{ height: pad }} />}
          ListHeaderComponent={
            editing ? (
              <View style={s.listHead}>
                {/* City, heading and count as one small line that wraps only between phrases. */}
                <Txt weight="semibold" accessibilityRole="header" testID="search-heading">
                  {lead}
                  {summary ? (
                    <Txt size="small" tone="muted">
                      {`\u00a0· ${joinPhrases(summary.split(" · "))}`}
                    </Txt>
                  ) : null}
                </Txt>
              </View>
            ) : undefined
          }
          ListEmptyComponent={
            <View style={s.empty}>
              <Txt weight="semibold">{tr("search.empty.title")}</Txt>
              <Txt tone="muted">{tr("search.empty.body")}</Txt>
            </View>
          }
          ListFooterComponent={state === "more" ? <StateView state="loading" /> : undefined}
          onEndReached={loadMore}
          onEndReachedThreshold={0.4}
          refreshing={false}
          onRefresh={() => setTick((x) => x + 1)}
        />
      )}

      <Sheet open={sheet === "kind"} onClose={() => setSheet(null)} title={tr("filters.type")}>
        <Option
          label={tr("chip.anyType")}
          on={!query.kind}
          onPress={() => (setSheet(null), apply({ kind: undefined }))}
        />
        {KINDS.map((k) => (
          <Option
            key={k}
            label={tr(`kind.${k}`)}
            on={query.kind === k}
            onPress={() => (setSheet(null), apply({ kind: k }))}
            testID={`kind-${k}`}
          />
        ))}
      </Sheet>
      <Sheet open={sheet === "who"} onClose={() => setSheet(null)} title={tr("chip.who")}>
        {/* Four choices here (Co-living too), so tinted rows rather than the home sheet's three-way segmented control. */}
        <Option
          label={tr("who.any")}
          on={!query.gender}
          onPress={() => (setSheet(null), apply({ gender: undefined }))}
        />
        {(["girls", "boys", "coed"] as const).map((g) => (
          <Option
            key={g}
            label={tr(`audience.${g}`)}
            on={query.gender === g}
            onPress={() => (setSheet(null), apply({ gender: g }))}
          />
        ))}
      </Sheet>
      <Sheet open={sheet === "budget"} onClose={() => setSheet(null)} title={tr("chip.budget")}>
        <RangeChips
          testIDPrefix="budget"
          options={BUDGETS.map((b) => ({ label: budgetLabel(b) }))}
          selected={budget}
          onChange={(i) => {
            const b = BUDGETS[i]!;
            setSheet(null);
            apply({
              rent_min_paise: b.min !== undefined ? b.min * 100 : undefined,
              rent_max_paise: b.max !== undefined ? b.max * 100 : undefined,
            });
          }}
        />
        <Option
          label={tr("chip.anyBudget")}
          on={!query.rent_min_paise && !query.rent_max_paise}
          onPress={() => (
            setSheet(null),
            apply({ rent_min_paise: undefined, rent_max_paise: undefined })
          )}
        />
      </Sheet>
      <Sheet
        open={sheet === "room"}
        onClose={() => setSheet(null)}
        title={tr("filters.room")}
        footer={<Button label={tr("chip.apply")} onPress={() => setSheet(null)} style={s.grow} />}
      >
        {[1, 2, 3, 4].map((n) => (
          <Option
            key={n}
            check
            label={
              n === 1
                ? tr("sharing.single")
                : n === 4
                  ? tr("sharing.fourPlus")
                  : tr("sharing.n", { n })
            }
            on={sharing.includes(n)}
            onPress={() =>
              apply({
                sharing: sharing.includes(n) ? sharing.filter((x) => x !== n) : [...sharing, n],
              })
            }
          />
        ))}
        <Option
          check
          label={tr("room.ac")}
          on={!!query.ac}
          onPress={() => apply({ ac: !query.ac || undefined })}
        />
        <Option
          check
          label={tr("room.attachedBath")}
          on={!!query.attached_bath}
          onPress={() => apply({ attached_bath: !query.attached_bath || undefined })}
        />
      </Sheet>
      <Sheet open={sheet === "food"} onClose={() => setSheet(null)} title={tr("filters.food")}>
        <Option
          label={tr("chip.anyFood")}
          on={!query.food && !query.veg_only}
          onPress={() => (setSheet(null), apply({ food: undefined, veg_only: undefined }))}
        />
        <Option
          label={tr("food.included")}
          on={query.food === "included" && !query.veg_only}
          onPress={() => (setSheet(null), apply({ food: "included", veg_only: undefined }))}
        />
        <Option
          label={tr("food.vegOnly")}
          on={!!query.veg_only}
          onPress={() => (setSheet(null), apply({ food: "included", veg_only: true }))}
        />
        <Option
          label={tr("card.noFood")}
          on={query.food === "not_included"}
          onPress={() => (setSheet(null), apply({ food: "not_included", veg_only: undefined }))}
        />
      </Sheet>
      <Sheet open={sheet === "move"} onClose={() => setSheet(null)} title={tr("filters.moveIn")}>
        <Txt size="small" tone="muted">
          {tr("filters.moveInHelp")}
        </Txt>
        <Option
          label={tr("chip.anyTime")}
          on={!query.move_in}
          onPress={() => (setSheet(null), apply({ move_in: undefined }))}
        />
        <Calendar
          value={query.move_in ?? ""}
          onChange={(d) => (setSheet(null), apply({ move_in: d }))}
          min={istToday()}
          quick={moveInQuickPicks(istToday())}
          testID="move-in"
        />
      </Sheet>
      <Sheet open={sheet === "sort"} onClose={() => setSheet(null)} title={tr("sort.label")}>
        {sorts.map((x) => (
          <Option
            key={x}
            label={tr(`sort.${x}` as MessageKey)}
            on={(query.sort ?? "relevance") === x}
            onPress={() => (setSheet(null), apply({ sort: x === "relevance" ? undefined : x }))}
          />
        ))}
      </Sheet>
      <MoreFilters
        key={sheet === "more" ? "open" : "closed"}
        open={sheet === "more"}
        onClose={() => setSheet(null)}
        query={query}
        onApply={(over) => {
          setSheet(null);
          apply(over);
        }}
      />
    </SafeAreaView>
  );
}

/** "More filters": verified only and amenities, chosen together and applied with "Show results". */
function MoreFilters({
  open,
  onClose,
  query,
  onApply,
}: {
  open: boolean;
  onClose: () => void;
  query: SearchQuery;
  onApply: (over: Partial<SearchQuery>) => void;
}) {
  const { tr } = useLocale();
  const s = useS();
  const [verified, setVerified] = useState(!!query.verified_only);
  const [amenities, setAmenities] = useState<string[]>(query.amenities ?? []);
  // At the largest text sizes the two buttons no longer fit side by side: one under the other, full width.
  const stack = useWindowDimensions().fontScale > 1.35;
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={tr("filters.title")}
      testID="more-filters"
      footer={
        <>
          <Button
            kind="secondary"
            label={tr("filters.clear")}
            style={stack && s.full}
            onPress={() => (setVerified(false), setAmenities([]))}
          />
          <Button
            label={tr("filters.apply")}
            style={stack ? s.full : s.grow}
            onPress={() =>
              onApply({
                verified_only: verified || undefined,
                amenities: amenities as SearchQuery["amenities"],
              })
            }
            testID="filters-apply"
          />
        </>
      }
    >
      <Group title={tr("filters.verifiedOnly")}>
        <Option
          check
          label={tr("filters.verifiedHelp")}
          on={verified}
          onPress={() => setVerified(!verified)}
        />
      </Group>
      <Group title={tr("filters.amenities")}>
        {AMENITY_FILTERS.map((a) => (
          <Option
            key={a}
            check
            label={tr(`amenity.${a}` as MessageKey)}
            on={amenities.includes(a)}
            onPress={() =>
              setAmenities((x) => (x.includes(a) ? x.filter((y) => y !== a) : [...x, a]))
            }
          />
        ))}
      </Group>
    </Sheet>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  const m = useMetrics();
  return (
    <View style={{ paddingTop: m.sm }}>
      <Txt weight="semibold">{title}</Txt>
      {children}
    </View>
  );
}

const useS = makeStyles((m) => ({
  screen: { flex: 1, backgroundColor: color["surface-subtle"] },
  header: {
    backgroundColor: color.surface,
    borderBottomWidth: 1,
    borderBottomColor: color.line,
  },
  summary: {
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderColor: color["line-input"],
    borderRadius: tokens.radius.search,
    backgroundColor: color.surface,
  },
  input: { color: color.ink, padding: 0, minHeight: m.tx(24) },
  suggestions: {
    borderWidth: 1,
    borderColor: color.line,
    borderRadius: tokens.radius.control,
    backgroundColor: color.surface,
  },
  list: {},
  listHead: { gap: m.sp(2), marginBottom: m.sm },
  empty: {
    gap: m.xs,
    padding: m.xl,
    borderRadius: tokens.radius.card,
    borderWidth: 1,
    borderColor: color.line,
    backgroundColor: color.surface,
  },
  grow: { flex: 1 },
  full: { width: "100%" },
}));
