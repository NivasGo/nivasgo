import { listCities } from "@nivasgo/api-client";
import { useState } from "react";
import { Pressable, TextInput } from "react-native";
import { cityChoices, cityName, filterCities, showCitySearch } from "@/city-core";
import { publicApi, useApi, useCity } from "@/data";
import { Icon } from "@/Icon";
import { useLocale } from "@/locale";
import { Option, Sheet } from "@/Sheet";
import { color, makeStyles, tokens, TEXT_SCALING, useMetrics, useType } from "@/theme";
import { Txt } from "@/ui";

/**
 * The city control (in the header on Home, next to the language selector): a pill with the current city that opens a sheet listing the cities to choose from (a
 * search field above the list once it has more than CITY_SEARCH_FROM cities). Not a toggle between two.
 */
export function CitySelector({ compact = false }: { compact?: boolean } = {}) {
  const { locale, tr } = useLocale();
  const st = useSt();
  const m = useMetrics();
  const type = useType();
  const { city, setCity } = useCity();
  const cities = useApi(() => listCities({ client: publicApi }), "cities");
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const all = cities.data ?? [];
  const current = all.find((c) => c.slug === city);
  const shown = filterCities(all, q);
  const close = () => {
    setOpen(false);
    setQ("");
  };
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${tr("city.change")}: ${current ? cityName(locale, current) : ""}`}
        onPress={() => setOpen(true)}
        style={[st.pill, compact && st.compact]}
        testID="city-selector"
      >
        <Icon name="pin" size={m.tx(18)} />
        <Txt size="small" weight="medium" numberOfLines={1} style={{ flexShrink: 1 }}>
          {current ? cityName(locale, current) : tr("city.label")}
        </Txt>
        {!compact && <Icon name="chevron-down" size={m.tx(16)} />}
      </Pressable>
      <Sheet open={open} onClose={close} title={tr("city.label")}>
        {showCitySearch(all.length) && (
          <TextInput
            {...TEXT_SCALING}
            value={q}
            onChangeText={setQ}
            placeholder={tr("city.search")}
            placeholderTextColor={color["ink-muted"]}
            accessibilityLabel={tr("city.search")}
            style={[type(locale), st.search]}
          />
        )}
        {cityChoices(shown, city).map(({ city: c, live }) => (
          <Option
            key={c.slug}
            label={cityName(locale, c)}
            on={c.slug === city}
            disabled={!live}
            note={live ? undefined : tr("city.comingSoon")}
            testID={`city-${c.slug}`}
            onPress={() => {
              setCity(c.slug);
              close();
            }}
          />
        ))}
        {shown.length === 0 && <Txt tone="muted">{tr("city.none")}</Txt>}
      </Sheet>
    </>
  );
}

const useSt = makeStyles((m) => ({
  pill: {
    minHeight: tokens.touchTarget,
    alignSelf: "flex-start",
    maxWidth: "100%",
    flexDirection: "row",
    alignItems: "center",
    gap: m.sp(6),
    paddingHorizontal: m.md,
    borderRadius: tokens.radius.chip,
    borderWidth: 1,
    borderColor: color["line-input"],
    backgroundColor: color.surface,
  },
  /** In the header beside the language pill: shares the row, shrinks (name ends in an ellipsis only at the very narrowest). */
  compact: {
    alignSelf: "center",
    maxWidth: undefined,
    flexShrink: 1,
    minWidth: 0,
    paddingHorizontal: m.sp(10),
  },
  search: {
    minHeight: tokens.touchTarget,
    paddingHorizontal: m.md,
    borderWidth: 1,
    borderColor: color["line-input"],
    borderRadius: tokens.radius.control,
    color: color.ink,
  },
}));
