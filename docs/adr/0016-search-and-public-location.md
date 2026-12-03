# 0016 — Search, fuzzed public location, maps adapters

**Status:** Proposed (2026-12-01), part of the phase 3 PR labelled `needs-srini-review`.

## Context

Tenants search by locality, landmark or "near me" and want distances ("1.2 km from Wipro Circle")
and a map. The privacy rule is that public listings show locality only, no address and no
coordinates, until a visit or booking is accepted. Exact distances leak location: distances from a
handful of chosen points trilaterate the building. Maps and geocoding vendors (Google, Ola Maps,
Mappls) differ in terms; Google and Mappls forbid showing their results on another vendor's map,
and Google allows caching coordinates for at most 30 days.

## Decision

**Public location.** `properties.public_location` is the real point moved by a random 150–400 m,
set by a trigger when the location changes and not settable by hand (CHECK: within 450 m of the
real point). Every public distance, distance sort and approximate-map circle uses it, and distances
are rounded to 100 m. Probing from many points can only recover the fuzzed point. The real
location is never returned publicly. The listing page shows a 600 m circle around the fuzzed point.

_Amended 2026-12-01 (migration 016):_ a correction of the real location by at most 100 m keeps
the existing public point, so many small edits cannot produce a cloud of public points to average.
It is re-fuzzed when the location moves more than 100 m, or when keeping it would put it nearer
than 150 m or further than 450 m from the new real point.

**Search anchors** are our own reference data: cities, localities and landmarks (migration 011),
with public centroids. A locality search covers a radius around its centre (default 4 km) plus
every property in that locality. "Near me" is resolved in the browser to the nearest locality
centre, so the device location is never sent to us. Provider places (offices, buildings) are
resolved to a point for one search and never stored.

**Availability** is derived (`bed_availability` view: available, on_notice with the date it frees
up, occupied, repair). Search shows only listings confirmed within `VACANCY_FRESH_DAYS` with a
matching bed; a stale listing page still renders, says so, and hides counts.

**Maps** go through `app/integrations/maps.py`: `simulated` (our data), `none`, `google`, `ola`,
`mappls`, chosen by `MAPS_PROVIDER`; the browser map uses the same vendor
(`MAPS_PROVIDER` on the web app, read at runtime). Failures degrade to "no suggestions" and are logged to
`integration_events` (codes only). Without a vendor the map is a plain plan of locality pins.

**SEO**: indexable pages are `/pg/{city}`, `/pg/{city}/{locality}`, `/pg/{city}/{locality}/{girls|boys|coliving}`
and `/listing/{slug}`; filtered `/search` pages are `noindex`. JSON-LD carries locality-level
address only, never `geo`.

## Consequences

- Distances are approximate (up to ~0.5 km off); acceptable for choosing where to look.
- Changing the fuzz radius later re-fuzzes only properties whose location changes; a migration can
  re-fuzz all if needed.
- Locality/landmark centroids are approximate and must be checked before marketing a locality.
- Choosing a maps vendor is a paid-service decision; the code works without one.
