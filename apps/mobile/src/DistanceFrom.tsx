import { errorMessage } from "@nivasgo/i18n";
import {
  listLocalities,
  mySavedPlaces,
  problemCode,
  resolvePlace,
  savePlace,
  searchPlaces,
  type Place,
  type SavedPlace,
} from "@nivasgo/api-client";
import * as Location from "expo-location";
import { useEffect, useState } from "react";
import { Pressable, TextInput, useWindowDimensions, View } from "react-native";
import { publicApi, useApi } from "@/data";
import { FilterChip } from "@/FilterChip";
import { Icon } from "@/Icon";
import { placeName } from "@/listing-text";
import { useLocale } from "@/locale";
import { nearestLocality, type SearchQuery } from "@/search-core";
import { useSession } from "@/session";
import { Sheet } from "@/Sheet";
import { color, makeStyles, tokens, TEXT_SCALING, useMetrics, useType } from "@/theme";
import { Txt } from "@/ui";

/** The "Distance from" part of the query: a locality or landmark slug, or a point (3 decimals) with its name. */
export type From = Pick<
  SearchQuery,
  "from_locality" | "from_landmark" | "from_lat" | "from_lng" | "from_name"
>;
const round = (n: number) => Math.round(n * 1000) / 1000;

/**
 * "Distance from: Add your office or college" (the web's DistanceFrom, as a bottom sheet). Choose a saved place
 * (signed in), "Use my location", or type an office, college or area. Results then show "X km from <place>" and
 * sort by distance. Signed in, the chosen place can be saved to the account ("Save", as on the web; up to 5).
 *
 * Privacy, as the web's "Near me": the phone's location is asked for only when "Use my location" is tapped, and
 * it never leaves the phone. The nearest public locality centre is picked here (search-core.nearestLocality) and
 * only that locality's slug goes into the search. Nothing is stored on the server.
 */
export function DistanceFrom({
  city,
  current,
  fromName,
  onChange,
}: {
  city: string;
  current: From;
  fromName: string | null;
  onChange: (from: From | null) => void;
}) {
  const { locale, tr } = useLocale();
  const { width } = useWindowDimensions();
  const m = useMetrics();
  const s = useS();
  const type = useType();
  const { user, withAuth } = useSession();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [places, setPlaces] = useState<Place[] | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const saved = useApi(
    async () =>
      user
        ? ((await withAuth((client) => mySavedPlaces({ client }))) ?? { data: [] })
        : { data: [] },
    `saved-places:${user?.id ?? ""}:${open}`,
  );
  const mine = (saved.data ?? []).filter((p) => p.city_slug === city);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const isCurrent = (p: SavedPlace) =>
    p.kind === "locality"
      ? p.locality_slug === current.from_locality
      : p.kind === "landmark"
        ? p.landmark_slug === current.from_landmark
        : p.lat === current.from_lat && p.lng === current.from_lng;
  const alreadySaved = mine.some(isCurrent);

  const saveCurrent = async () => {
    setSaving(true);
    setSaveError(null);
    const r = await withAuth((client) =>
      savePlace({
        client,
        body: {
          city_slug: city,
          label: (fromName ?? "").trim().slice(0, 80),
          locality_slug: current.from_locality ?? null,
          landmark_slug: current.from_landmark ?? null,
          lat: current.from_lat ?? null,
          lng: current.from_lng ?? null,
        },
      }),
    );
    setSaving(false);
    if (r?.data) saved.reload();
    else if (r) setSaveError(errorMessage(locale, problemCode(r.error)));
  };

  useEffect(() => {
    const text = q.trim();
    if (text.length < 2) return;
    let alive = true;
    const timer = setTimeout(async () => {
      const { data } = await searchPlaces({ client: publicApi, query: { city, q: text } });
      if (alive) setPlaces((data ?? []).filter((p) => p.kind !== "listing").slice(0, 6));
    }, 250);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [q, city]);

  const done = (from: From) => {
    setOpen(false);
    setQ("");
    setPlaces(null);
    setNote(null);
    onChange(from);
  };

  const choose = async (p: Place) => {
    if (p.kind === "locality" && p.slug) return done({ from_locality: p.slug });
    if (p.kind === "landmark" && p.slug) return done({ from_landmark: p.slug });
    let point = p.lat != null && p.lng != null ? { lat: p.lat, lng: p.lng } : null;
    if (!point && p.ref) {
      const { data } = await resolvePlace({ client: publicApi, query: { ref: p.ref } });
      point = data ? { lat: data.lat, lng: data.lng } : null;
    }
    if (!point) return setNote(tr("distFrom.none"));
    done({ from_lat: round(point.lat), from_lng: round(point.lng), from_name: p.name });
  };

  const chooseSaved = (p: SavedPlace) =>
    p.kind === "locality" && p.locality_slug
      ? done({ from_locality: p.locality_slug })
      : p.kind === "landmark" && p.landmark_slug
        ? done({ from_landmark: p.landmark_slug })
        : p.lat != null && p.lng != null
          ? done({ from_lat: p.lat, from_lng: p.lng, from_name: p.label })
          : undefined;

  // Permission is asked here, on the tap, never before. The position stays on the phone.
  const locateMe = async () => {
    setNote(tr("search.locating"));
    try {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (perm.status !== "granted") return setNote(tr("search.locationDenied"));
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Low });
      const { data } = await listLocalities({ client: publicApi, path: { city } });
      const nearest = nearestLocality(data ?? [], pos.coords.latitude, pos.coords.longitude);
      if (!nearest) return setNote(tr("search.locationDenied"));
      done({ from_locality: nearest.slug });
    } catch {
      setNote(tr("search.locationDenied"));
    }
  };

  return (
    <>
      {fromName ? (
        <View style={[s.pill, s.pillSet, { height: m.chip, paddingLeft: m.md }]}>
          {/* The name ends with "…" when long; tapping it opens the sheet, which shows it in full. */}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${tr("distFrom.label")}: ${fromName}`}
            onPress={() => setOpen(true)}
            style={s.pillMain}
          >
            <Icon name="pin" size={m.tx(14)} tint={color.surface} />
            <Txt
              size="small"
              tone="onPrimary"
              style={{ flexShrink: 1, maxWidth: width * 0.5 }}
              numberOfLines={1}
            >
              <Txt size="small" tone="onPrimary">
                {`${tr("distFrom.short")}: `}
              </Txt>
              <Txt size="small" weight="semibold" tone="onPrimary">
                {fromName}
              </Txt>
            </Txt>
          </Pressable>
          {user && !saved.loading && !alreadySaved && (
            <Pressable
              accessibilityRole="button"
              disabled={saving}
              onPress={() => void saveCurrent()}
              style={s.save}
              testID="distance-from-save"
            >
              <Txt
                size="small"
                weight="semibold"
                tone="onPrimary"
                style={{ textDecorationLine: "underline" }}
              >
                {tr("distFrom.save")}
              </Txt>
            </Pressable>
          )}
          {user && alreadySaved && (
            <Txt size="small" tone="onPrimary" testID="distance-from-saved">
              {tr("distFrom.saved")}
            </Txt>
          )}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={tr("distFrom.remove")}
            onPress={() => onChange(null)}
            style={s.x}
          >
            <Txt weight="semibold" tone="onPrimary">
              ✕
            </Txt>
          </Pressable>
        </View>
      ) : (
        <FilterChip
          chevron
          label={tr("distFrom.short")}
          accessibilityLabel={tr("distFrom.label")}
          icon={(tint) => <Icon name="pin" size={m.tx(14)} tint={tint} />}
          onPress={() => setOpen(true)}
          testID="distance-from"
        />
      )}
      {saveError && (
        <Txt size="small" tone="danger" accessibilityRole="alert">
          {saveError}
        </Txt>
      )}
      <Sheet open={open} onClose={() => setOpen(false)} title={tr("distFrom.label")}>
        <Txt tone="muted">{fromName ?? tr("distFrom.add")}</Txt>
        <Pressable
          accessibilityRole="button"
          onPress={locateMe}
          style={s.row}
          testID="use-my-location"
        >
          <Icon name="pin" size={m.tx(18)} />
          <View style={{ flex: 1 }}>
            <Txt weight="semibold">{tr("distFrom.useLocation")}</Txt>
            <Txt size="small" tone="muted">
              {tr("distFrom.locationNote")}
            </Txt>
          </View>
        </Pressable>
        {mine.length > 0 && (
          <View style={{ gap: m.sp(2), marginTop: m.sm }}>
            <Txt size="label">{tr("distFrom.yourPlaces")}</Txt>
            {mine.map((p) => (
              <Pressable
                key={p.id}
                accessibilityRole="button"
                onPress={() => chooseSaved(p)}
                style={s.row}
              >
                <Icon name={p.kind === "landmark" ? "college" : "pin"} size={m.tx(18)} />
                <Txt weight="semibold">{p.label}</Txt>
              </Pressable>
            ))}
          </View>
        )}
        <Txt size="label" style={{ marginTop: m.md }}>
          {tr("distFrom.label")}
        </Txt>
        <TextInput
          {...TEXT_SCALING}
          value={q}
          onChangeText={(v) => {
            setQ(v.slice(0, 80));
            if (v.trim().length < 2) setPlaces(null);
          }}
          placeholder={tr("distFrom.placeholder")}
          placeholderTextColor={color["ink-subtle"]}
          accessibilityLabel={tr("distFrom.label")}
          style={[type(locale, "regular", "body"), s.input]}
          testID="distance-from-input"
        />
        {places && places.length === 0 && (
          <Txt size="small" tone="muted">
            {tr("distFrom.none")}
          </Txt>
        )}
        {places?.map((p) => (
          <Pressable
            key={`${p.kind}:${p.slug ?? p.ref}`}
            accessibilityRole="button"
            onPress={() => void choose(p)}
            style={s.place}
            testID={`distance-place-${p.kind}-${p.slug ?? "point"}`}
          >
            <Txt weight="semibold">{placeName(locale, p)}</Txt>
            {p.secondary && (
              <Txt size="small" tone="muted">
                {p.secondary}
              </Txt>
            )}
          </Pressable>
        ))}
        {note && (
          <Txt size="small" tone="muted" accessibilityRole="alert">
            {note}
          </Txt>
        )}
        <Txt size="small" tone="muted" style={{ marginTop: m.sm }}>
          {tr(user ? "distFrom.noteSignedIn" : "distFrom.note")}
        </Txt>
      </Sheet>
    </>
  );
}

const useS = makeStyles((m) => ({
  pill: {
    flexDirection: "row",
    alignItems: "center",
    gap: m.sm,
    borderRadius: tokens.radius.chip,
    borderWidth: 1,
  },
  pillSet: { borderColor: color.ink, backgroundColor: color.ink },
  pillMain: {
    flexShrink: 1,
    alignSelf: "stretch",
    flexDirection: "row",
    alignItems: "center",
    gap: m.sm,
  },
  save: {
    minHeight: tokens.touchTarget,
    justifyContent: "center",
    paddingHorizontal: m.sp(6),
    marginVertical: -m.sm,
  },
  x: {
    width: tokens.touchTarget,
    height: tokens.touchTarget,
    marginVertical: -m.sm,
    alignItems: "center",
    justifyContent: "center",
  },
  row: { minHeight: m.field, flexDirection: "row", alignItems: "center", gap: m.md },
  input: {
    minHeight: m.tx(48),
    borderWidth: 1,
    borderColor: color["line-input"],
    borderRadius: tokens.radius.field,
    paddingHorizontal: m.sp(14),
    color: color.ink,
  },
  place: {
    minHeight: m.tx(48),
    justifyContent: "center",
    paddingVertical: m.sp(6),
    borderBottomWidth: 1,
    borderBottomColor: color.line,
  },
}));
