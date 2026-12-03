# Reference data: cities, localities, landmarks and transit points

Cities, localities, landmarks (offices, colleges, transit, hospitals) and place aliases are reference
data, added by migrations (011, 026, 027, 028) and kept when tests truncate the database.

## Transit points (metro, railway, bus)

- A transit point is a landmark with `kind = 'transit'` and a `transit_mode` (`metro`, `railway`, `bus`);
  the database refuses one without the other.
- `property_transit` holds each property's two nearest transit points within 3 km. They are measured from
  `properties.public_location` (the point moved 150–400 m, ADR 0016), never the real location, and rounded
  to 100 m. So "300 m from Ameerpet Metro" can be off by a few hundred metres on purpose.
- Triggers keep it current: when a property's pin moves, and when any landmark is added, moved or removed
  (every property is recomputed; a few thousand rows take well under a second).

## Correcting or adding a point

Coordinates in migration 028 come from public maps and are about ±100 m. To fix one, or add a station,
write a new migration (merged migrations are never edited):

```sql
-- 0NN_transit_fixes.sql
UPDATE landmarks SET location = pt(17.4370, 78.3953) WHERE city_slug = 'hyderabad' AND slug = 'madhapur-metro';
INSERT INTO landmarks (city_slug, slug, name, name_te, kind, transit_mode, location) VALUES
  ('hyderabad', 'lb-nagar-metro', 'LB Nagar Metro', 'ఎల్‌బీ నగర్ మెట్రో', 'transit', 'metro', pt(17.3470, 78.5513));
```

The landmark trigger recomputes every property's transit points in the same transaction. Add the Telugu
name too (`packages/i18n/REVIEW-te.md` lists strings for native review; landmark names are checked there
by hand).
