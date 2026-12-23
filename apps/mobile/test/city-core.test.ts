import { describe, expect, it } from "vitest";
import { cityName, CITY_SEARCH_FROM, filterCities, showCitySearch } from "../src/city-core";

const cities = [
  { slug: "hyderabad", name: "Hyderabad", name_te: "హైదరాబాద్" },
  { slug: "vijayawada", name: "Vijayawada", name_te: "విజయవాడ" },
];

describe("city list", () => {
  it("shows a search field only when the list is long", () => {
    expect(showCitySearch(2)).toBe(false);
    expect(showCitySearch(CITY_SEARCH_FROM)).toBe(false);
    expect(showCitySearch(CITY_SEARCH_FROM + 1)).toBe(true);
  });

  it("filters by English or Telugu name, ignoring case", () => {
    expect(filterCities(cities, "")).toHaveLength(2);
    expect(filterCities(cities, " VIJAY ").map((c) => c.slug)).toEqual(["vijayawada"]);
    expect(filterCities(cities, "హైద").map((c) => c.slug)).toEqual(["hyderabad"]);
    expect(filterCities(cities, "zzz")).toEqual([]);
  });

  it("names a city in Telugu when there is a Telugu name", () => {
    expect(cityName("te", cities[0]!)).toBe("హైదరాబాద్");
    expect(cityName("en", cities[0]!)).toBe("Hyderabad");
    expect(cityName("hi", cities[0]!)).toBe("Hyderabad");
    expect(cityName("te", { slug: "x", name: "X" })).toBe("X");
  });
});
