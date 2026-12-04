-- 028_listing_facts: the facts the search cards and listing page show (search/listing redesign, part A).
-- Additive only.
--   * Electricity terms (included / metered / a fixed amount a month), warden on site, visitor hours from.
--     Veg / non-veg is derived from food_included + veg_only (no new column).
--   * Transit points: landmarks of kind 'transit' get a mode (metro / railway / bus), plus more stations.
--   * property_transit: the 2 nearest transit points per property, measured from public_location (the
--     fuzzed point, ADR 0016), never the real location, rounded to 100 m. Kept current by triggers.
-- Availability freshness stays derived (property_vacancy.last_verified_at); the API calls it
-- availability_updated_at. The residents' safety score is avg(reviews.safety) from property_review_stats.

-- 1. Listing facts set by the owner.
ALTER TABLE properties
    ADD COLUMN electricity text NOT NULL DEFAULT 'included'
        CHECK (electricity IN ('included', 'metered', 'fixed')),
    -- 'fixed': the amount a month; 'metered': optional rate per unit (kWh). Paise, never rupees.
    ADD COLUMN electricity_fixed_paise bigint CHECK (electricity_fixed_paise > 0),
    ADD COLUMN electricity_unit_paise  bigint CHECK (electricity_unit_paise > 0),
    ADD COLUMN warden_on_site boolean NOT NULL DEFAULT false,
    ADD COLUMN visitors_from  time,
    ADD CONSTRAINT electricity_amounts CHECK (
        (electricity = 'fixed') = (electricity_fixed_paise IS NOT NULL)
        AND (electricity_unit_paise IS NULL OR electricity = 'metered')),
    ADD CONSTRAINT visitor_hours_order CHECK (
        visitors_from IS NULL OR visitors_until IS NULL OR visitors_from < visitors_until);

-- Electricity terms are the source of truth; rent_includes keeps 'electricity' in step with them. Existing
-- listings: 'included' when rent_includes says so, otherwise 'metered' (the usual case when it is extra).
UPDATE properties SET electricity = CASE WHEN 'electricity' = ANY(rent_includes) THEN 'included' ELSE 'metered' END;
ALTER TABLE properties ALTER COLUMN electricity SET DEFAULT 'metered';

CREATE FUNCTION properties_electricity_sync() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'UPDATE' AND NEW.electricity IS NOT DISTINCT FROM OLD.electricity
       AND NEW.rent_includes IS DISTINCT FROM OLD.rent_includes THEN
        -- Only the "rent includes" list changed: it decides.
        IF 'electricity' = ANY(NEW.rent_includes) THEN
            NEW.electricity := 'included';
            NEW.electricity_fixed_paise := NULL;
            NEW.electricity_unit_paise := NULL;
        ELSIF NEW.electricity = 'included' THEN
            NEW.electricity := 'metered';
        END IF;
    END IF;
    NEW.rent_includes := array_remove(NEW.rent_includes, 'electricity')
        || CASE WHEN NEW.electricity = 'included' THEN ARRAY['electricity'] ELSE '{}'::text[] END;
    RETURN NEW;
END $$;
CREATE TRIGGER properties_electricity_sync BEFORE INSERT OR UPDATE ON properties
    FOR EACH ROW EXECUTE FUNCTION properties_electricity_sync();

-- 2. Transit points: a mode on every transit landmark.
ALTER TABLE landmarks ADD COLUMN transit_mode text CHECK (transit_mode IN ('metro', 'railway', 'bus'));
UPDATE landmarks SET transit_mode = CASE
    WHEN slug LIKE '%-metro' THEN 'metro'
    WHEN slug LIKE '%-station' AND slug NOT LIKE '%bus%' THEN 'railway'
    ELSE 'bus' END
WHERE kind = 'transit';
ALTER TABLE landmarks ADD CONSTRAINT transit_has_mode CHECK ((kind = 'transit') = (transit_mode IS NOT NULL));

-- Stations and stops near the areas people search (coordinates from public maps, about +/- 100 m;
-- docs/runbooks/reference-data.md says how to correct them).
INSERT INTO landmarks (city_slug, slug, name, name_te, kind, transit_mode, location) VALUES
  ('hyderabad', 'miyapur-metro',         'Miyapur Metro',          'మియాపూర్ మెట్రో',          'transit', 'metro',   pt(17.4966, 78.3731)),
  ('hyderabad', 'jntu-college-metro',    'JNTU College Metro',     'జేఎన్‌టీయూ కాలేజ్ మెట్రో',    'transit', 'metro',   pt(17.4991, 78.3894)),
  ('hyderabad', 'kphb-colony-metro',     'KPHB Colony Metro',      'కేపీహెచ్‌బీ కాలనీ మెట్రో',     'transit', 'metro',   pt(17.4937, 78.4009)),
  ('hyderabad', 'kukatpally-metro',      'Kukatpally Metro',       'కూకట్‌పల్లి మెట్రో',         'transit', 'metro',   pt(17.4847, 78.4116)),
  ('hyderabad', 'sr-nagar-metro',        'SR Nagar Metro',         'ఎస్.ఆర్. నగర్ మెట్రో',       'transit', 'metro',   pt(17.4414, 78.4440)),
  ('hyderabad', 'begumpet-metro',        'Begumpet Metro',         'బేగంపేట్ మెట్రో',           'transit', 'metro',   pt(17.4378, 78.4590)),
  ('hyderabad', 'raidurg-metro',         'Raidurg Metro',          'రాయదుర్గం మెట్రో',          'transit', 'metro',   pt(17.4408, 78.3800)),
  ('hyderabad', 'durgam-cheruvu-metro',  'Durgam Cheruvu Metro',   'దుర్గం చెరువు మెట్రో',        'transit', 'metro',   pt(17.4431, 78.3871)),
  ('hyderabad', 'madhapur-metro',        'Madhapur Metro',         'మాదాపూర్ మెట్రో',           'transit', 'metro',   pt(17.4370, 78.3953)),
  ('hyderabad', 'peddamma-gudi-metro',   'Peddamma Gudi Metro',    'పెద్దమ్మ గుడి మెట్రో',        'transit', 'metro',   pt(17.4320, 78.4062)),
  ('hyderabad', 'dilsukhnagar-metro',    'Dilsukhnagar Metro',     'దిల్‌సుఖ్‌నగర్ మెట్రో',        'transit', 'metro',   pt(17.3689, 78.5260)),
  ('hyderabad', 'hyderabad-deccan-station', 'Hyderabad Deccan (Nampally) Station', 'హైదరాబాద్ దక్కన్ (నాంపల్లి) స్టేషన్', 'transit', 'railway', pt(17.3920, 78.4676)),
  ('hyderabad', 'lingampally-station',   'Lingampally Station',    'లింగంపల్లి స్టేషన్',         'transit', 'railway', pt(17.4834, 78.3156)),
  ('hyderabad', 'hitech-city-mmts-station', 'Hitech City MMTS Station', 'హైటెక్ సిటీ ఎంఎంటీఎస్ స్టేషన్', 'transit', 'railway', pt(17.4569, 78.3747)),
  ('hyderabad', 'kondapur-bus-stop',     'Kondapur bus stop',      'కొండాపూర్ బస్ స్టాప్',        'transit', 'bus',     pt(17.4627, 78.3655)),
  ('hyderabad', 'kukatpally-bus-stop',   'Kukatpally bus stop',    'కూకట్‌పల్లి బస్ స్టాప్',       'transit', 'bus',     pt(17.4852, 78.4103)),
  ('hyderabad', 'dilsukhnagar-bus-stop', 'Dilsukhnagar bus stop',  'దిల్‌సుఖ్‌నగర్ బస్ స్టాప్',     'transit', 'bus',     pt(17.3686, 78.5249)),
  ('vijayawada', 'benz-circle-bus-stop', 'Benz Circle bus stop',   'బెంజ్ సర్కిల్ బస్ స్టాప్',     'transit', 'bus',     pt(16.4993, 80.6566)),
  ('vijayawada', 'patamata-bus-stop',    'Patamata bus stop',      'పటమట బస్ స్టాప్',           'transit', 'bus',     pt(16.4924, 80.6650)),
  ('vijayawada', 'kanuru-bus-stop',      'Kanuru bus stop',        'కానూరు బస్ స్టాప్',          'transit', 'bus',     pt(16.4927, 80.6853)),
  ('visakhapatnam', 'dwaraka-bus-station', 'Dwaraka Bus Station',  'ద్వారకా బస్ స్టేషన్',         'transit', 'bus',     pt(17.7262, 83.3033)),
  ('visakhapatnam', 'maddilapalem-bus-stop', 'Maddilapalem bus stop', 'మద్దిలపాలెం బస్ స్టాప్',   'transit', 'bus',     pt(17.7370, 83.3200)),
  ('visakhapatnam', 'gajuwaka-bus-stop', 'Gajuwaka bus stop',      'గాజువాక బస్ స్టాప్',         'transit', 'bus',     pt(17.6922, 83.2116)),
  ('visakhapatnam', 'mvp-colony-bus-stop', 'MVP Colony bus stop',  'ఎంవీపీ కాలనీ బస్ స్టాప్',     'transit', 'bus',     pt(17.7430, 83.3330)),
  ('visakhapatnam', 'rushikonda-bus-stop', 'Rushikonda bus stop',  'రుషికొండ బస్ స్టాప్',         'transit', 'bus',     pt(17.7825, 83.3845));

-- 3. The two nearest transit points per property (within 3 km), from the fuzzed public location.
CREATE TABLE property_transit (
    property_id uuid NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
    rank        smallint NOT NULL CHECK (rank IN (1, 2)),
    landmark_id uuid NOT NULL REFERENCES landmarks(id) ON DELETE CASCADE,
    distance_m  integer NOT NULL CHECK (distance_m >= 100 AND distance_m % 100 = 0),
    PRIMARY KEY (property_id, rank)
);

CREATE FUNCTION refresh_property_transit(pid uuid) RETURNS void LANGUAGE sql AS $$
    DELETE FROM property_transit WHERE property_id = pid;
    INSERT INTO property_transit (property_id, rank, landmark_id, distance_m)
    SELECT pid, row_number() OVER (ORDER BY d, lm.slug), lm.id,
           greatest(100, round(d::numeric, -2))::int
    FROM properties p
    CROSS JOIN LATERAL (
        SELECT lm.id, lm.slug, ST_Distance(p.public_location, lm.location) AS d
        FROM landmarks lm
        WHERE lm.kind = 'transit' AND ST_DWithin(p.public_location, lm.location, 3000)
        ORDER BY ST_Distance(p.public_location, lm.location), lm.slug
        LIMIT 2
    ) lm
    WHERE p.id = pid AND p.public_location IS NOT NULL;
$$;

CREATE FUNCTION property_transit_on_property() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    PERFORM refresh_property_transit(NEW.id);
    RETURN NULL;
END $$;
CREATE TRIGGER property_transit_on_insert AFTER INSERT ON properties
    FOR EACH ROW EXECUTE FUNCTION property_transit_on_property();
CREATE TRIGGER property_transit_on_move AFTER UPDATE ON properties
    FOR EACH ROW WHEN (OLD.public_location::text IS DISTINCT FROM NEW.public_location::text)
    EXECUTE FUNCTION property_transit_on_property();

-- A transit point added, moved or removed: recompute every property (a few thousand rows at most).
CREATE FUNCTION property_transit_on_landmarks() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    PERFORM refresh_property_transit(id) FROM properties WHERE public_location IS NOT NULL;
    RETURN NULL;
END $$;
CREATE TRIGGER property_transit_on_landmark_change AFTER INSERT OR UPDATE OR DELETE ON landmarks
    FOR EACH STATEMENT EXECUTE FUNCTION property_transit_on_landmarks();

-- Backfill.
SELECT refresh_property_transit(id) FROM properties WHERE public_location IS NOT NULL;
