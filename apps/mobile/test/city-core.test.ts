import { describe, expect, it } from "vitest";
import {
  cityChoices,
  cityIsLive,
  cityName,
  CITY_SEARCH_FROM,
  filterCities,
  showCitySearch,
} from "../src/city-core";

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

describe("live cities", () => {
  const list = [
    { slug: "pune", name: "Pune", listings: 0 },
    { slug: "hyderabad", name: "Hyderabad", listings: 12 },
    { slug: "vijayawada", name: "Vijayawada", listings: 3 },
  ];
  it("is live only with places", () => {
    expect(cityIsLive({ listings: 0 })).toBe(false);
    expect(cityIsLive({ listings: 1 })).toBe(true);
  });
  it("lists live cities first and marks the rest coming soon", () => {
    const c = cityChoices(list, "hyderabad");
    expect(c.map((x) => [x.city.slug, x.live])).toEqual([
      ["hyderabad", true],
      ["vijayawada", true],
      ["pune", false],
    ]);
  });
  it("keeps the selected city pickable even with no places", () => {
    expect(cityChoices(list, "pune").find((x) => x.city.slug === "pune")?.live).toBe(true);
  });
});
