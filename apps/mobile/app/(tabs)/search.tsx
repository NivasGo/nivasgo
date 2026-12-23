import {
  listCities,
  searchListings,
  searchPlaces,
  type ListingCard as Card,
  type Place,
} from "@nivasgo/api-client";
import { errorMessage, formatDate, formatPaise, type MessageKey } from "@nivasgo/i18n";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  FlatList,
  PixelRatio,
  Pressable,
  StyleSheet,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { DatePicker } from "@/DatePicker";
import { istToday, moveInQuickPicks } from "@/date-core";
import { PlaceRow } from "@/PlaceRow";
import { SafeAreaView } from "react-native-safe-area-context";
import { DistanceFrom, type From } from "@/DistanceFrom";
import { ResultCard } from "@/ListingCard";
import { SideScroll } from "@/SideScroll";
import { joinPhrases, pagePadding } from "@/layout-core";
import { placeName } from "@/listing-text";
import { publicApi, useApi, useCity } from "@/data";
import { useLocale } from "@/locale";
import {
  AMENITY_FILTERS,
  BUDGETS,
  activeFilterCount,
  currentBudget,
  hasDistanceFrom,
  KINDS,
  moreFilterCount,
  replaceParams,
  toApiQuery,
  type Params,
  type SearchQuery,
} from "@/search-core";
import { Option, Sheet } from "@/Sheet";
import { color, font, tokens, TEXT_SCALING } from "@/theme";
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
  const { width } = useWindowDimensions();
  const pad = pagePadding(width);
  // The search box is the first item of the chip row: about half the screen, wider with a bigger font.
  const searchWidth = Math.round(
    Math.min(
      width * 0.5 * Math.min(PixelRatio.getFontScale(), tokens.maxFontScale),
      width - pad * 2,
    ),
  );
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
  const [showFilters, setShowFilters] = useState(false);
  // The chips fold away again once a sheet closes (state adjusted while rendering, not in an effect).
  const [seenSheet, setSeenSheet] = useState<ChipSheet>(null);
  if (seenSheet !== sheet) {
    setSeenSheet(sheet);
    if (!sheet && seenSheet) setShowFilters(false);
  }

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
  const dayLabel = (d: string) => formatDate(locale, new Date(`${d}T12:00:00+05:30`));
  const anchored = !!(query.locality || query.landmark) || hasDistanceFrom(query);
  const sorts = SORTS.filter((x) => x !== "distance" || anchored);
  const more = moreFilterCount(query);
  const activeCount = activeFilterCount(query);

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
  const headingLine = summary ? `${lead}\u00a0· ${joinPhrases(summary.split(" · "))}` : lead;

  const setFrom = (from: From | null) =>
    apply({
      from_locality: from?.from_locality ?? undefined,
      from_landmark: from?.from_landmark ?? undefined,
      from_lat: from?.from_lat ?? undefined,
      from_lng: from?.from_lng ?? undefined,
      from_name: from?.from_name ?? undefined,
      sort: from ? "distance" : query.sort === "distance" ? undefined : query.sort,
    });

  const fromName = page?.from ?? null;
  const distanceFrom = (
    <DistanceFrom city={query.city} current={query} fromName={fromName} onChange={setFrom} />
  );

  return (
    <SafeAreaView style={s.screen} edges={["left", "right"]}>
      <View style={[s.header, { paddingHorizontal: pad, paddingVertical: pad / 2, gap: pad / 2 }]}>
        {/* One compact row that scrolls sideways (fade at the edge): search, Filters, Distance, Sort. */}
        <SideScroll gap={pad / 2} accessibilityLabel={tr("chip.label")}>
          {/* Uncontrolled: a controlled value lags fast deletes on Android and puts letters back.
              A new search (home, a chip, a picked place) remounts it with the new text. */}
          <TextInput
            key={`q:${seenQ ?? ""}`}
            {...TEXT_SCALING}
            defaultValue={text}
            onChangeText={(v) => {
              setText(v);
              if (v.trim().length < 2) setPlaces([]);
            }}
            autoFocus={params.focus === "1"}
            placeholder={tr("search.boxShort")}
            placeholderTextColor={color["ink-muted"]}
            accessibilityLabel={tr("search.box")}
            returnKeyType="search"
            // Search what the box shows, not the last typed state (it can lag behind fast deletes).
            onSubmitEditing={(e) => {
              const q = e.nativeEvent.text.trim();
              setText(q);
              setPlaces([]);
              apply({ q: q || undefined, locality: undefined, landmark: undefined });
            }}
            // No fixed line height in a text field: Android clips Telugu vowel signs at the top when the font is large.
            style={[
              font(locale, "regular", "body"),
              { lineHeight: undefined, width: searchWidth },
              s.input,
            ]}
            maxLength={80}
            testID="search-box"
          />
          <FilterChip
            label={activeCount ? tr("filters.count", { count: activeCount }) : tr("filters.title")}
            active={activeCount > 0}
            caret={false}
            onPress={() => setShowFilters((v) => !v)}
            testID="filters-toggle"
            expanded={showFilters}
          />
          {!fromName && distanceFrom}
          <FilterChip
            label={
              query.sort
                ? `${tr("sort.short")}: ${tr(`sort.${query.sort}` as MessageKey)}`
                : tr("sort.short")
            }
            accessibilityLabel={tr("sort.label")}
            active={!!query.sort}
            onPress={() => setSheet("sort")}
          />
        </SideScroll>
        {/* A chosen place gets its own row so its Save and remove buttons are never hidden off the side. */}
        {fromName && <View style={{ flexDirection: "row" }}>{distanceFrom}</View>}
        {places.length > 0 && (
          <View style={s.suggestions} accessibilityRole="list">
            {places.map((p) => (
              <PlaceRow key={`${p.kind}${p.slug ?? p.ref}`} place={p} q={text} onPick={choose} />
            ))}
          </View>
        )}
        {showFilters && (
          <View style={s.chips} accessibilityLabel={tr("chip.label")}>
            <FilterChip
              label={query.kind ? tr(`kind.${query.kind}`) : tr("filters.type")}
              active={!!query.kind}
              onPress={() => setSheet("kind")}
              testID="chip-type"
            />
            <FilterChip
              label={query.gender ? tr(`who.${query.gender}`) : tr("chip.who")}
              active={!!query.gender}
              onPress={() => setSheet("who")}
            />
            <FilterChip
              label={
                budget >= 0
                  ? budgetLabel(BUDGETS[budget]!)
                  : query.rent_min_paise || query.rent_max_paise
                    ? tr("filters.rent")
                    : tr("chip.budget")
              }
              active={!!(query.rent_min_paise || query.rent_max_paise)}
              onPress={() => setSheet("budget")}
            />
            <FilterChip
              label={roomCount ? `${tr("filters.room")} · ${roomCount}` : tr("filters.room")}
              active={roomCount > 0}
              onPress={() => setSheet("room")}
            />
            <FilterChip
              label={
                query.veg_only
                  ? tr("food.vegOnly")
                  : query.food === "included"
                    ? tr("food.included")
                    : query.food === "not_included"
                      ? tr("card.noFood")
                      : tr("filters.food")
              }
              active={!!(query.food || query.veg_only)}
              onPress={() => setSheet("food")}
            />
            <FilterChip
              label={query.move_in ? dayLabel(query.move_in) : tr("chip.moveIn")}
              active={!!query.move_in}
              onPress={() => setSheet("move")}
            />
            <FilterChip
              label={more ? tr("filters.count", { count: more }) : tr("chip.more")}
              active={more > 0}
              onPress={() => setSheet("more")}
              caret={false}
              testID="chip-more"
            />
          </View>
        )}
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
          contentContainerStyle={[s.list, { padding: pad, paddingBottom: pad * 2 }]}
          ItemSeparatorComponent={() => <View style={{ height: pad }} />}
          ListHeaderComponent={
            <View style={s.listHead}>
              {/* City, heading and count as one small line that wraps only between phrases. */}
              <Txt size="small" tone="muted" accessibilityRole="header" testID="search-heading">
                {headingLine}
              </Txt>
            </View>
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
        <Option
          label={tr("chip.anyBudget")}
          on={!query.rent_min_paise && !query.rent_max_paise}
          onPress={() => (
            setSheet(null),
            apply({ rent_min_paise: undefined, rent_max_paise: undefined })
          )}
        />
        {BUDGETS.map((b, i) => (
          <Option
            key={i}
            label={budgetLabel(b)}
            on={i === budget}
            onPress={() => (
              setSheet(null),
              apply({
                rent_min_paise: b.min !== undefined ? b.min * 100 : undefined,
                rent_max_paise: b.max !== undefined ? b.max * 100 : undefined,
              })
            )}
          />
        ))}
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
        <DatePicker
          label={tr("filters.moveIn")}
          value={query.move_in ?? istToday()}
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

/** A filter chip: shows its value and is filled ink when set; opens its sheet. */
function FilterChip({
  label,
  active,
  onPress,
  caret = true,
  testID,
  expanded,
  accessibilityLabel,
}: {
  label: string;
  accessibilityLabel?: string;
  active: boolean;
  onPress: () => void;
  caret?: boolean;
  testID?: string;
  /** Set on the "Filters" button: whether the chips under it are shown. */
  expanded?: boolean;
}) {
  const { width } = useWindowDimensions();
  // Tighter chips on narrow phones, so Filters, Distance from and Sort share one row.
  const padH = Math.round(pagePadding(width) * 0.8);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ selected: active, ...(expanded === undefined ? {} : { expanded }) }}
      onPress={onPress}
      style={[
        s.chip,
        { paddingHorizontal: padH },
        expanded === undefined ? null : s.toggle,
        active && s.chipOn,
      ]}
      testID={testID}
    >
      <Txt weight="semibold" tone={active ? "onPrimary" : "ink"}>
        {expanded !== undefined ? `${label} ${expanded ? "▴" : "▾"}` : caret ? `${label} ▾` : label}
      </Txt>
    </Pressable>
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
  const [verified, setVerified] = useState(!!query.verified_only);
  const [amenities, setAmenities] = useState<string[]>(query.amenities ?? []);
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
            onPress={() => (setVerified(false), setAmenities([]))}
          />
          <Button
            label={tr("filters.apply")}
            style={s.grow}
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
  return (
    <View style={{ paddingTop: 8 }}>
      <Txt weight="semibold">{title}</Txt>
      {children}
    </View>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: color["surface-subtle"] },
  header: {
    backgroundColor: color.surface,
    borderBottomWidth: 1,
    borderBottomColor: color.line,
  },
  input: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: color["line-input"],
    borderRadius: tokens.radius.control,
    paddingHorizontal: 14,
    paddingVertical: tokens.layout.grid / 2,
    color: color.ink,
  },
  suggestions: {
    borderWidth: 1,
    borderColor: color.line,
    borderRadius: tokens.radius.control,
    backgroundColor: color.surface,
  },
  chips: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 },
  // Filters, Distance from and Sort stay on one row; a long name shrinks and ends with "…" (the sheet shows it whole).
  chipsOneRow: { flexWrap: "nowrap" },
  chip: {
    minHeight: tokens.touchTarget,
    paddingHorizontal: 16,
    borderRadius: tokens.radius.chip,
    borderWidth: 1,
    borderColor: color["line-input"],
    backgroundColor: color.surface,
    justifyContent: "center",
  },
  toggle: { alignSelf: "flex-start" },
  chipOn: { backgroundColor: color.ink, borderColor: color.ink },
  list: {},
  listHead: { gap: 2, marginBottom: 8 },
  empty: {
    gap: 4,
    padding: 24,
    borderRadius: tokens.radius.card,
    borderWidth: 1,
    borderColor: color.line,
    backgroundColor: color.surface,
  },
  grow: { flex: 1 },
});
