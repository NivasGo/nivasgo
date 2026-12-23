import { describe, expect, it } from "vitest";
import {
  activeFilterCount,
  currentBudget,
  daysSince,
  firstOpenRoom,
  isFullRoom,
  istDayKey,
  menuDays,
  nearestLocality,
  replaceParams,
  roomKey,
  toApiQuery,
  toParams,
} from "../src/search-core";

describe("search params", () => {
  it("map rupees to paise and drop what is malformed", () => {
    const q = toApiQuery(
      {
        city: "hyderabad",
        kind: "hostel",
        gender: "girls",
        rent_min: "6000",
        rent_max: "9000",
        sharing: "2,3,9",
        ac: "1",
        food: "included",
        veg: "1",
        amenities: "wifi,sauna",
        move_in: "2026-12-10",
        sort: "rent",
        locality: "Not a slug!",
      },
      "vijayawada",
    );
    expect(q).toMatchObject({
      city: "hyderabad",
      kind: "hostel",
      gender: "girls",
      rent_min_paise: 600000,
      rent_max_paise: 900000,
      sharing: [2, 3],
      ac: true,
      food: "included",
      veg_only: true,
      amenities: ["wifi"],
      move_in: "2026-12-10",
      sort: "rent",
    });
    expect(q.locality).toBeUndefined();
    expect(toApiQuery({ kind: "hotel" }, "hyderabad").kind).toBeUndefined();
  });

  it("round trip through route params", () => {
    const params = {
      city: "hyderabad",
      kind: "pg",
      rent_max: "6000",
      sharing: "1,2",
      from_locality: "madhapur",
      sort: "distance",
    };
    expect(toParams(toApiQuery(params, "hyderabad"))).toEqual(params);
  });

  it("send a typed place as a point rounded to about 100 m", () => {
    const q = toApiQuery(
      { from_lat: "17.448312", from_lng: "78.391549", from_name: "Office" },
      "x",
    );
    expect([q.from_lat, q.from_lng, q.from_name]).toEqual([17.448, 78.392, "Office"]);
  });

  it("drop a distance sort with nothing to measure from", () => {
    expect(toApiQuery({ sort: "distance" }, "hyderabad").sort).toBeUndefined();
    expect(toApiQuery({ sort: "distance", from_locality: "ameerpet" }, "h").sort).toBe("distance");
  });

  it("clear params the new query leaves out", () => {
    const p = replaceParams({ city: "hyderabad", kind: "pg" });
    expect(p.kind).toBe("pg");
    expect(p.gender).toBe("");
    expect(p.from_locality).toBe("");
  });

  it("know the budget chip", () => {
    expect(currentBudget({ rent_min_paise: 600000, rent_max_paise: 900000 })).toBe(1);
    expect(currentBudget({ rent_max_paise: 600000 })).toBe(0);
    expect(currentBudget({})).toBe(-1);
  });
});

describe("use my location", () => {
  const all = [
    { slug: "ameerpet", lat: 17.4375, lng: 78.4482 },
    { slug: "madhapur", lat: 17.4483, lng: 78.3915 },
  ];
  it("picks the nearest public locality centre on the phone", () => {
    expect(nearestLocality(all, 17.45, 78.39)?.slug).toBe("madhapur");
    expect(nearestLocality(all, 17.44, 78.45)?.slug).toBe("ameerpet");
  });
  it("gives nothing more than 25 km away", () => {
    expect(nearestLocality(all, 16.5, 80.6)).toBeNull();
  });
});

describe("listing", () => {
  it("opens on the first room with a bed, skipping full ones", () => {
    expect(
      firstOpenRoom([{ available_beds: 0 }, { available_beds: 2 }, { available_beds: 1 }]),
    ).toBe(1);
    expect(firstOpenRoom([{ available_beds: 1 }, { available_beds: 3 }])).toBe(0);
  });
  it("falls back to a room that isn't confirmed full, then the first", () => {
    expect(firstOpenRoom([{ available_beds: 0 }, { available_beds: null }])).toBe(1);
    expect(firstOpenRoom([{ available_beds: 0 }, { available_beds: 0 }])).toBe(0);
    // Availability out of date: nothing is confirmed, so nothing counts as full.
    expect(firstOpenRoom([{ available_beds: 0 }, { available_beds: 2 }], false)).toBe(0);
  });
  it("calls a room full only when availability is current", () => {
    expect(isFullRoom({ available_beds: 0 })).toBe(true);
    expect(isFullRoom({ available_beds: 0 }, false)).toBe(false);
    expect(isFullRoom({ available_beds: null })).toBe(false);
  });
  it("keys a room type as the web does", () => {
    expect(roomKey({ sharing: 2, ac: true, attached_bath: false, rent_paise: 900000 })).toBe(
      "2-1-0-900000",
    );
  });
  it("shows today's menu first, in IST", () => {
    // 2026-12-06 20:00 UTC is Monday 7 Dec 01:30 in IST.
    const today = istDayKey(new Date("2026-12-06T20:00:00Z"));
    expect(today).toBe("mon");
    const menu = { mon: {}, tue: {}, sat: {}, sun: {} };
    expect(menuDays(menu, "sat").shown).toEqual(["sat", "sun", "mon", "tue"]);
    expect(menuDays(menu, "wed").shown).toEqual(["mon", "tue", "sat", "sun"]);
  });
  it("counts days since the beds were updated", () => {
    const now = new Date("2026-12-04T10:00:00Z");
    expect(daysSince("2026-12-04T01:00:00Z", now)).toBe(0);
    expect(daysSince("2026-12-02T23:00:00Z", now)).toBe(2);
    expect(daysSince(null, now)).toBeNull();
  });
});

describe("activeFilterCount", () => {
  it("counts the chips that are set, with each More filters choice", () => {
    expect(activeFilterCount({})).toBe(0);
    expect(activeFilterCount({ kind: "pg" })).toBe(1);
    expect(
      activeFilterCount({
        kind: "pg",
        gender: "girls",
        sharing: [2, 3],
        ac: true,
        food: "included",
      }),
    ).toBe(4); // room counts once, whatever is picked in it
    expect(activeFilterCount({ verified_only: true, amenities: ["wifi", "lift"] })).toBe(3);
    expect(activeFilterCount({ rent_max_paise: 600000, move_in: "2026-12-20" })).toBe(2);
  });
});
