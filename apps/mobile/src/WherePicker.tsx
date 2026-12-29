import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  listCities,
  listLocalities,
  listShortcuts,
  searchPlaces,
  type Place,
} from "@nivasgo/api-client";
import * as Location from "expo-location";
import { useEffect, useState } from "react";
import { Modal, Pressable, ScrollView, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { publicApi, useApi } from "@/data";
import { Icon } from "@/Icon";
import { placeName } from "@/listing-text";
import { useLocale } from "@/locale";
import { PlaceRow } from "@/PlaceRow";
import { cityChoices } from "@/city-core";
import { isSpot } from "@/place-core";
import { nearestLocality } from "@/search-core";
import { color, makeStyles, tokens, TEXT_SCALING, useMetrics, useType } from "@/theme";
import { Txt } from "@/ui";

const RECENT_KEY = "nivasgo.recent-places";

async function readRecent(): Promise<Place[]> {
  try {
    const v: unknown = JSON.parse((await AsyncStorage.getItem(RECENT_KEY)) ?? "[]");
    return Array.isArray(v) ? (v as Place[]).slice(0, 3) : [];
  } catch {
    return [];
  }
}

/** Remembers the last few areas and landmarks picked, on this phone only (no listings, no provider places). */
async function remember(p: Place) {
  if (p.kind !== "locality" && p.kind !== "landmark") return;
  const keep = (await readRecent()).filter((r) => !(r.kind === p.kind && r.slug === p.slug));
  await AsyncStorage.setItem(RECENT_KEY, JSON.stringify([p, ...keep].slice(0, 5)));
}

/** The query a picked suggestion means for /search (a listing opens its page instead). */
export function placeParams(p: Place): Record<string, string> | null {
  if (p.kind === "listing") return null;
  if (p.kind === "locality" && p.slug) return { locality: p.slug };
  if (p.kind === "landmark" && p.slug) return { landmark: p.slug };
  return { q: p.name };
}

/**
 * The "Where" picker (app follows web PR 255, canvas 2026-12-19): a full-screen sheet with city tabs, the typed
 * text with bold letters in each row, areas first and then colleges, offices and metro (each with its type and
 * count of places). Empty, it offers Places near me, Recent and Popular in the city. The phone's location never
 * leaves the phone: only the nearest public area's slug is used.
 */
export function WherePicker(props: Props) {
  return (
    <Modal
      visible={props.open}
      animationType="slide"
      onRequestClose={props.onClose}
      statusBarTranslucent
    >
      {props.open && <WhereBody {...props} />}
    </Modal>
  );
}

type Props = {
  open: boolean;
  onClose: () => void;
  city: string;
  onCity: (slug: string) => void;
  initial: string;
  onPickPlace: (p: Place, city: string) => void;
  onSubmitText: (text: string, city: string) => void;
};

function WhereBody({ onClose, city, onCity, initial, onPickPlace, onSubmitText }: Props) {
  const { locale, tr } = useLocale();
  const st = useSt();
  const m = useMetrics();
  const type = useType();
  const [text, setText] = useState(initial);
  const [found, setItems] = useState<Place[]>([]);
  const [recent, setRecent] = useState<Place[]>([]);
  const [note, setNote] = useState<string | null>(null);
  const q = text.trim();
  const typing = q.length >= 2;
  const items = typing ? found : [];

  useEffect(() => {
    void readRecent().then(setRecent);
  }, []);

  const cities = useApi(() => listCities({ client: publicApi }), "cities");
  const localities = useApi(
    () => listLocalities({ client: publicApi, path: { city } }),
    `loc:${city}`,
  );
  const shortcuts = useApi(
    () => listShortcuts({ client: publicApi, path: { city } }),
    `sc:${city}`,
  );

  useEffect(() => {
    if (!typing) return;
    let alive = true;
    const timer = setTimeout(async () => {
      const { data } = await searchPlaces({ client: publicApi, query: { city, q } });
      if (alive) setItems(data ?? []);
    }, 200);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [q, typing, city]);

  // Popular: the busiest areas (with their count of places) and the first colleges or offices.
  const popular: Place[] = [
    ...[...(localities.data ?? [])]
      .filter((l) => l.listings > 0)
      .sort((a, b) => b.listings - a.listings || b.available_beds - a.available_beds)
      .slice(0, 3)
      .map<Place>((l) => ({
        kind: "locality",
        slug: l.slug,
        name: l.name,
        name_te: l.name_te,
        secondary: null,
        ref: null,
        lat: null,
        lng: null,
        places: l.listings,
      })),
    ...(shortcuts.data ?? [])
      .filter((x) => x.nearby.length > 0 && (x.landmark_slug || x.locality_slug))
      .slice(0, 2)
      .map<Place>((x) => ({
        kind: x.landmark_slug ? "landmark" : "locality",
        landmark_kind: x.icon,
        slug: x.landmark_slug ?? x.locality_slug,
        name: x.name,
        name_te: x.name_te,
        secondary: null,
        ref: null,
        lat: null,
        lng: null,
      })),
  ];

  const pick = (p: Place) => {
    void remember(p);
    onPickPlace(p, city);
  };

  const nearMe = async () => {
    setNote(null);
    try {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (!perm.granted) return setNote(tr("search.locationDenied"));
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Low });
      const { data } = await listLocalities({ client: publicApi, path: { city } });
      const nearest = nearestLocality(data ?? [], pos.coords.latitude, pos.coords.longitude);
      if (!nearest) return setNote(tr("search.locationDenied"));
      onPickPlace(
        {
          kind: "locality",
          slug: nearest.slug,
          name: nearest.name,
          name_te: nearest.name_te,
          secondary: null,
          ref: null,
          lat: null,
          lng: null,
        },
        city,
      );
    } catch {
      setNote(tr("search.locationDenied"));
    }
  };

  const cityRow = (cities.data ?? []).find((c) => c.slug === city);
  const cityLabel = cityRow ? placeName(locale, cityRow) : city;
  const firstSpot = items.findIndex(isSpot);

  return (
    <>
      <SafeAreaView style={st.screen} edges={["top", "bottom"]}>
        <View style={st.header}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={tr("where.back")}
            testID="where-back"
            onPress={onClose}
            style={st.back}
          >
            <View style={{ transform: [{ rotate: "180deg" }] }}>
              <Icon name="chevron-right" size={m.tx(22)} />
            </View>
          </Pressable>
          <View style={st.inputWrap}>
            <Icon name="search" size={m.tx(18)} tint={color["ink-muted"]} />
            <TextInput
              {...TEXT_SCALING}
              value={text}
              onChangeText={(v) => setText(v.slice(0, 80))}
              autoFocus
              placeholder={tr("home.search.wherePlaceholder")}
              placeholderTextColor={color["ink-subtle"]}
              accessibilityLabel={tr("home.search.where")}
              returnKeyType="search"
              onSubmitEditing={() => onSubmitText(text.trim(), city)}
              style={[type(locale, "regular", "value"), st.input]}
              testID="where-input"
            />
          </View>
        </View>
        <ScrollView
          contentContainerStyle={st.body}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
        >
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={st.tabs}
            accessibilityRole="tablist"
            accessibilityLabel={tr("where.city")}
          >
            {cityChoices(cities.data ?? [], city).map(({ city: c, live }) => {
              const on = c.slug === city;
              return (
                <Pressable
                  key={c.slug}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: on, disabled: !live }}
                  disabled={!live}
                  onPress={() => {
                    onCity(c.slug);
                    setItems([]);
                  }}
                  style={[st.tab, on && st.tabOn, !live && { opacity: 0.55 }]}
                >
                  <Txt weight="semibold" style={{ color: on ? color.surface : color.ink }}>
                    {placeName(locale, c)}
                    {live ? "" : ` · ${tr("city.comingSoon")}`}
                  </Txt>
                </Pressable>
              );
            })}
          </ScrollView>

          {note && (
            <Txt tone="danger" accessibilityRole="alert">
              {note}
            </Txt>
          )}

          {typing ? (
            items.length === 0 ? (
              <Txt tone="muted">{tr("search.noSuggestions")}</Txt>
            ) : (
              items.map((p, i) => (
                <View key={`${p.kind}-${p.slug ?? p.ref ?? i}-${i}`}>
                  {i === firstSpot && (
                    <Txt size="label" tone="muted" style={st.group}>
                      {tr("where.group")}
                    </Txt>
                  )}
                  <PlaceRow place={p} q={q} onPick={pick} />
                </View>
              ))
            )
          ) : (
            <>
              <Pressable
                accessibilityRole="button"
                onPress={nearMe}
                style={st.near}
                testID="where-near-me"
              >
                <Icon name="pin" size={m.tx(20)} tint={color["accent-text"]} />
                <View style={{ flex: 1 }}>
                  <Txt weight="semibold">{tr("where.nearMe")}</Txt>
                  <Txt size="small" tone="muted">
                    {tr("where.nearMeText")}
                  </Txt>
                </View>
              </Pressable>
              {recent.length > 0 && (
                <>
                  <Txt size="label" tone="muted" style={st.group}>
                    {tr("where.recent")}
                  </Txt>
                  {recent.map((p, i) => (
                    <PlaceRow key={`r-${p.kind}-${p.slug}-${i}`} place={p} onPick={pick} />
                  ))}
                </>
              )}
              {popular.length > 0 && (
                <>
                  <Txt size="label" tone="muted" style={st.group}>
                    {tr("where.popular", { city: cityLabel })}
                  </Txt>
                  {popular.map((p, i) => (
                    <PlaceRow key={`p-${p.kind}-${p.slug}-${i}`} place={p} onPick={pick} />
                  ))}
                </>
              )}
            </>
          )}
        </ScrollView>
      </SafeAreaView>
    </>
  );
}

const useSt = makeStyles((m) => ({
  screen: { flex: 1, backgroundColor: color.surface },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: m.xs,
    paddingHorizontal: m.sm,
    paddingVertical: m.sm,
    borderBottomWidth: 1,
    borderBottomColor: color.line,
  },
  back: {
    width: tokens.touchTarget,
    height: tokens.touchTarget,
    alignItems: "center",
    justifyContent: "center",
  },
  inputWrap: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: m.sm,
    minHeight: tokens.touchTarget,
    paddingHorizontal: m.md,
    borderWidth: 1,
    borderColor: color["line-input"],
    borderRadius: tokens.radius.control,
  },
  input: { flex: 1, color: color.ink, minHeight: tokens.touchTarget },
  body: { paddingHorizontal: m.edge, paddingTop: m.lg, gap: m.xs, paddingBottom: m.sp(40) },
  tabs: { gap: m.sm, paddingBottom: m.md },
  tab: {
    minHeight: tokens.touchTarget,
    paddingHorizontal: m.lg,
    justifyContent: "center",
    borderRadius: tokens.radius.chip,
    borderWidth: 1,
    borderColor: color.line,
  },
  tabOn: { backgroundColor: color.ink, borderColor: color.ink },
  near: {
    flexDirection: "row",
    alignItems: "center",
    gap: m.md,
    minHeight: m.tx(56),
    paddingHorizontal: m.lg,
    borderWidth: 1,
    borderColor: color.line,
    borderRadius: tokens.radius.control,
    marginBottom: m.xs,
  },
  group: { paddingTop: m.lg, paddingBottom: m.xs, textTransform: "uppercase" },
}));
