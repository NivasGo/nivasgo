-- Phase 3: search & listings.
--   * cities / localities / landmarks: public reference data for search, SEO pages and distances.
--     Centroids are approximate public points (not properties); verify before launch.
--   * listing content on properties (slug, kind, amenities, meals, menu, house rules, deposits).
--   * public_location: the property's location moved by a fixed random 150-400 m, set once per
--     location change. Every public distance/approximate map uses it, so probing distances from many
--     points can only ever recover the fuzzed point, never the real one. The real location is never
--     returned by public endpoints.
--   * bed_availability: derived bed status with the design's words (available, on_notice, occupied,
--     repair) and the date a bed becomes available.
--   * shortlists, integration_events (health log for external services; codes only, no payloads).

CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE FUNCTION slugify(value text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
    SELECT trim(BOTH '-' FROM regexp_replace(lower(value), '[^a-z0-9]+', '-', 'g'))
$$;

CREATE TABLE cities (
    slug      text PRIMARY KEY CHECK (slug = slugify(slug)),
    name      text NOT NULL,
    name_te   text NOT NULL,
    state     text NOT NULL,
    centroid  geography(Point, 4326) NOT NULL,
    active    boolean NOT NULL DEFAULT true
);

CREATE TABLE localities (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    city_slug  text NOT NULL REFERENCES cities(slug),
    slug       text NOT NULL CHECK (slug = slugify(slug) AND slug <> ''),
    name       text NOT NULL,
    name_te    text,
    centroid   geography(Point, 4326) NOT NULL,
    popular    boolean NOT NULL DEFAULT false,
    UNIQUE (city_slug, slug)
);
CREATE INDEX localities_name_trgm ON localities USING gin (lower(name) gin_trgm_ops);
CREATE INDEX localities_centroid_gix ON localities USING gist (centroid);

CREATE TYPE landmark_kind AS ENUM ('office', 'college', 'transit', 'hospital', 'area');
CREATE TABLE landmarks (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    city_slug  text NOT NULL REFERENCES cities(slug),
    slug       text NOT NULL CHECK (slug = slugify(slug) AND slug <> ''),
    name       text NOT NULL,
    name_te    text,
    kind       landmark_kind NOT NULL,
    location   geography(Point, 4326) NOT NULL,
    UNIQUE (city_slug, slug)
);
CREATE INDEX landmarks_name_trgm ON landmarks USING gin (lower(name) gin_trgm_ops);
CREATE INDEX landmarks_location_gix ON landmarks USING gist (location);

CREATE FUNCTION pt(lat float8, lng float8) RETURNS geography LANGUAGE sql IMMUTABLE AS $$
    SELECT ST_SetSRID(ST_MakePoint(lng, lat), 4326)::geography
$$;

INSERT INTO cities (slug, name, name_te, state, centroid) VALUES
  ('hyderabad',  'Hyderabad',  'హైదరాబాద్', 'Telangana',      pt(17.3850, 78.4867)),
  ('vijayawada', 'Vijayawada', 'విజయవాడ',   'Andhra Pradesh', pt(16.5062, 80.6480));

INSERT INTO localities (city_slug, slug, name, name_te, centroid, popular) VALUES
  ('hyderabad', 'gachibowli',     'Gachibowli',     'గచ్చిబౌలి',       pt(17.4401, 78.3489), true),
  ('hyderabad', 'madhapur',       'Madhapur',       'మాదాపూర్',        pt(17.4483, 78.3915), true),
  ('hyderabad', 'kondapur',       'Kondapur',       'కొండాపూర్',       pt(17.4600, 78.3630), true),
  ('hyderabad', 'hitech-city',    'Hitech City',    'హైటెక్ సిటీ',      pt(17.4435, 78.3772), true),
  ('hyderabad', 'kukatpally',     'Kukatpally',     'కూకట్‌పల్లి',      pt(17.4849, 78.4138), true),
  ('hyderabad', 'ameerpet',       'Ameerpet',       'అమీర్‌పేట్',       pt(17.4375, 78.4482), true),
  ('hyderabad', 'sr-nagar',       'SR Nagar',       'ఎస్.ఆర్. నగర్',    pt(17.4416, 78.4404), true),
  ('hyderabad', 'manikonda',      'Manikonda',      'మణికొండ',         pt(17.4026, 78.3860), true),
  ('hyderabad', 'miyapur',        'Miyapur',        'మియాపూర్',        pt(17.4968, 78.3614), true),
  ('hyderabad', 'dilsukhnagar',   'Dilsukhnagar',   'దిల్‌సుఖ్‌నగర్',    pt(17.3687, 78.5247), true),
  ('hyderabad', 'begumpet',       'Begumpet',       'బేగంపేట్',        pt(17.4447, 78.4664), true),
  ('hyderabad', 'secunderabad',   'Secunderabad',   'సికింద్రాబాద్',     pt(17.4399, 78.4983), true),
  ('hyderabad', 'nanakramguda',   'Nanakramguda',   'నానక్‌రామ్‌గూడ',   pt(17.4170, 78.3420), false),
  ('hyderabad', 'gowlidoddi',     'Gowlidoddi',     'గౌలిదొడ్డి',       pt(17.4280, 78.3390), false),
  ('hyderabad', 'khajaguda',      'Khajaguda',      'ఖాజాగూడ',        pt(17.4140, 78.3700), false),
  ('hyderabad', 'telecom-nagar',  'Telecom Nagar',  'టెలికాం నగర్',     pt(17.4330, 78.3510), false),
  ('hyderabad', 'kothaguda',      'Kothaguda',      'కొత్తగూడ',        pt(17.4630, 78.3750), false),
  ('hyderabad', 'nizampet',       'Nizampet',       'నిజాంపేట్',       pt(17.5170, 78.3870), false),
  ('hyderabad', 'madinaguda',     'Madinaguda',     'మదీనాగూడ',       pt(17.4930, 78.3480), false),
  ('hyderabad', 'lingampally',    'Lingampally',    'లింగంపల్లి',       pt(17.4880, 78.3170), false),
  ('hyderabad', 'banjara-hills',  'Banjara Hills',  'బంజారా హిల్స్',    pt(17.4156, 78.4347), false),
  ('hyderabad', 'jubilee-hills',  'Jubilee Hills',  'జూబ్లీ హిల్స్',     pt(17.4325, 78.4070), false),
  ('hyderabad', 'lb-nagar',       'LB Nagar',       'ఎల్.బి. నగర్',     pt(17.3457, 78.5522), false),
  ('hyderabad', 'uppal',          'Uppal',          'ఉప్పల్',          pt(17.4058, 78.5591), false),
  ('hyderabad', 'tarnaka',        'Tarnaka',        'తార్నాక',         pt(17.4277, 78.5389), false),
  ('hyderabad', 'mehdipatnam',    'Mehdipatnam',    'మెహదీపట్నం',      pt(17.3950, 78.4390), false),
  ('hyderabad', 'kompally',       'Kompally',       'కొంపల్లి',         pt(17.5367, 78.4855), false),
  ('vijayawada', 'benz-circle',   'Benz Circle',    'బెంజ్ సర్కిల్',     pt(16.4996, 80.6560), true),
  ('vijayawada', 'labbipet',      'Labbipet',       'లబ్బీపేట',        pt(16.5050, 80.6440), true),
  ('vijayawada', 'governorpet',   'Governorpet',    'గవర్నర్‌పేట',      pt(16.5130, 80.6230), true),
  ('vijayawada', 'moghalrajpuram','Moghalrajpuram', 'మొగల్రాజపురం',    pt(16.5080, 80.6380), true),
  ('vijayawada', 'patamata',      'Patamata',       'పటమట',           pt(16.4930, 80.6690), true),
  ('vijayawada', 'gunadala',      'Gunadala',       'గుణదల',          pt(16.5230, 80.6620), true),
  ('vijayawada', 'auto-nagar',    'Auto Nagar',     'ఆటోనగర్',        pt(16.4980, 80.6790), false),
  ('vijayawada', 'kanuru',        'Kanuru',         'కానూరు',          pt(16.4860, 80.6930), false),
  ('vijayawada', 'poranki',       'Poranki',        'పోరంకి',          pt(16.4710, 80.7090), false),
  ('vijayawada', 'bhavanipuram',  'Bhavanipuram',   'భవానీపురం',        pt(16.5310, 80.5960), false),
  ('vijayawada', 'satyanarayanapuram', 'Satyanarayanapuram', 'సత్యనారాయణపురం', pt(16.5250, 80.6340), false);

INSERT INTO landmarks (city_slug, slug, name, name_te, kind, location) VALUES
  ('hyderabad', 'wipro-circle',          'Wipro Circle',              'విప్రో సర్కిల్',          'office',  pt(17.4239, 78.3435)),
  ('hyderabad', 'raheja-mindspace',      'Raheja Mindspace',          'రహేజా మైండ్‌స్పేస్',        'office',  pt(17.4413, 78.3820)),
  ('hyderabad', 'dlf-cyber-city',        'DLF Cyber City',            'డీఎల్‌ఎఫ్ సైబర్ సిటీ',      'office',  pt(17.4486, 78.3466)),
  ('hyderabad', 'cyber-towers',          'Cyber Towers',              'సైబర్ టవర్స్',            'office',  pt(17.4504, 78.3810)),
  ('hyderabad', 'financial-district',    'Financial District',        'ఫైనాన్షియల్ డిస్ట్రిక్ట్',    'office',  pt(17.4130, 78.3420)),
  ('hyderabad', 'university-of-hyderabad','University of Hyderabad',  'హైదరాబాద్ విశ్వవిద్యాలయం', 'college', pt(17.4580, 78.3260)),
  ('hyderabad', 'iiit-hyderabad',        'IIIT Hyderabad',            'ట్రిపుల్ ఐటీ హైదరాబాద్',     'college', pt(17.4455, 78.3489)),
  ('hyderabad', 'jntu-kukatpally',       'JNTU Kukatpally',           'జేఎన్‌టీయూ కూకట్‌పల్లి',     'college', pt(17.4933, 78.3915)),
  ('hyderabad', 'osmania-university',    'Osmania University',        'ఉస్మానియా విశ్వవిద్యాలయం',  'college', pt(17.4135, 78.5280)),
  ('hyderabad', 'ameerpet-metro',        'Ameerpet Metro',            'అమీర్‌పేట్ మెట్రో',          'transit', pt(17.4374, 78.4481)),
  ('hyderabad', 'hitec-city-metro',      'HITEC City Metro',          'హైటెక్ సిటీ మెట్రో',         'transit', pt(17.4473, 78.3762)),
  ('hyderabad', 'secunderabad-station',  'Secunderabad Railway Station','సికింద్రాబాద్ రైల్వే స్టేషన్', 'transit', pt(17.4337, 78.5016)),
  ('hyderabad', 'gachibowli-bus-stop',   'Gachibowli bus stop',       'గచ్చిబౌలి బస్ స్టాప్',       'transit', pt(17.4405, 78.3490)),
  ('vijayawada', 'vijayawada-station',   'Vijayawada Railway Station','విజయవాడ రైల్వే స్టేషన్',     'transit', pt(16.5180, 80.6200)),
  ('vijayawada', 'pnbs-bus-station',     'PNBS Bus Station',          'పీఎన్‌బీఎస్ బస్ స్టేషన్',     'transit', pt(16.5090, 80.6190)),
  ('vijayawada', 'siddhartha-engineering-college', 'Siddhartha Engineering College', 'సిద్ధార్థ ఇంజనీరింగ్ కళాశాల', 'college', pt(16.4866, 80.6926)),
  ('vijayawada', 'govt-general-hospital','Government General Hospital','ప్రభుత్వ సాధారణ ఆసుపత్రి',   'hospital', pt(16.5110, 80.6430));

-- Listing content --------------------------------------------------------------------------------

CREATE TYPE property_kind AS ENUM ('pg', 'hostel', 'coliving');

ALTER TABLE properties
    ADD COLUMN slug             text,
    ADD COLUMN locality_id      uuid REFERENCES localities(id),
    ADD COLUMN kind             property_kind NOT NULL DEFAULT 'pg',
    ADD COLUMN description      text CHECK (length(description) <= 2000),
    ADD COLUMN amenities        text[] NOT NULL DEFAULT '{}' CHECK (amenities <@ ARRAY[
        'wifi', 'washing_machine', 'laundry_service', 'housekeeping', 'power_backup', 'ro_water',
        'hot_water', 'cctv', 'biometric_entry', 'security_guard', 'study_table', 'wardrobe',
        'two_wheeler_parking', 'car_parking', 'lift', 'gym', 'tv_lounge', 'fridge']::text[]),
    ADD COLUMN meals            text[] NOT NULL DEFAULT '{}'
        CHECK (meals <@ ARRAY['breakfast', 'lunch', 'dinner']::text[]),
    ADD COLUMN veg_only         boolean NOT NULL DEFAULT false,
    ADD COLUMN food_menu        jsonb CHECK (food_menu IS NULL OR jsonb_typeof(food_menu) = 'object'),
    ADD COLUMN house_rules      text[] NOT NULL DEFAULT '{}' CHECK (house_rules <@ ARRAY[
        'no_cooking_in_rooms', 'no_smoking', 'no_alcohol', 'id_required', 'no_overnight_guests',
        'no_pets']::text[]),
    ADD COLUMN gate_closes_at   time,
    ADD COLUMN visitors_until   time,
    ADD COLUMN notice_days      int NOT NULL DEFAULT 30 CHECK (notice_days BETWEEN 0 AND 90),
    ADD COLUMN operating_since  int CHECK (operating_since BETWEEN 1950 AND 2100),
    ADD COLUMN manager_display_name text CHECK (length(manager_display_name) BETWEEN 2 AND 40),
    ADD COLUMN rent_includes    text[] NOT NULL DEFAULT '{}' CHECK (rent_includes <@ ARRAY[
        'food', 'wifi', 'housekeeping', 'electricity', 'water', 'laundry']::text[]),
    ADD COLUMN public_location  geography(Point, 4326),
    ADD COLUMN updated_at       timestamptz NOT NULL DEFAULT now();

ALTER TABLE rooms
    ADD COLUMN deposit_paise bigint CHECK (deposit_paise >= 0);  -- NULL = one month's rent

-- Backfill localities for existing properties: known locality by name, else a new locality at the
-- property's (fuzzed) point; unknown cities are added from the property's text.
INSERT INTO cities (slug, name, name_te, state, centroid)
SELECT DISTINCT ON (slugify(p.city)) slugify(p.city), p.city, p.city, 'Unknown',
       coalesce(p.location, pt(17.3850, 78.4867))
FROM properties p WHERE NOT EXISTS (SELECT 1 FROM cities c WHERE c.slug = slugify(p.city));

INSERT INTO localities (city_slug, slug, name, centroid)
SELECT DISTINCT ON (slugify(p.city), slugify(p.locality))
       slugify(p.city), slugify(p.locality), p.locality,
       coalesce(ST_Project(p.location, 300, radians(45))::geography, c.centroid)
FROM properties p JOIN cities c ON c.slug = slugify(p.city)
WHERE NOT EXISTS (SELECT 1 FROM localities l
                  WHERE l.city_slug = slugify(p.city) AND l.slug = slugify(p.locality));

UPDATE properties p SET locality_id = l.id
FROM localities l WHERE l.city_slug = slugify(p.city) AND l.slug = slugify(p.locality);

ALTER TABLE properties ALTER COLUMN locality_id SET NOT NULL;
CREATE INDEX ON properties (locality_id);

-- locality/city text columns follow locality_id (older code reads them).
-- Writers may give locality_id, or (older code) the locality + city text, which must name a known
-- locality.
CREATE FUNCTION properties_sync_locality() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.locality_id IS NULL
       OR (TG_OP = 'UPDATE' AND NEW.locality_id = OLD.locality_id
           AND (NEW.locality IS DISTINCT FROM OLD.locality OR NEW.city IS DISTINCT FROM OLD.city)) THEN
        SELECT l.id INTO NEW.locality_id FROM localities l
        WHERE l.city_slug = slugify(NEW.city) AND l.slug = slugify(NEW.locality);
        IF NEW.locality_id IS NULL THEN
            RAISE EXCEPTION 'unknown locality % in %', NEW.locality, NEW.city
                USING ERRCODE = 'foreign_key_violation', CONSTRAINT = 'properties_locality_id_fkey';
        END IF;
    END IF;
    SELECT l.name, c.name INTO NEW.locality, NEW.city
    FROM localities l JOIN cities c ON c.slug = l.city_slug WHERE l.id = NEW.locality_id;
    RETURN NEW;
END $$;
CREATE TRIGGER properties_sync_locality BEFORE INSERT OR UPDATE OF locality_id, locality, city
    ON properties FOR EACH ROW EXECUTE FUNCTION properties_sync_locality();

CREATE FUNCTION properties_fuzz_location() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.location IS NULL THEN
        NEW.public_location := NULL;
    ELSIF TG_OP = 'INSERT' OR NEW.location IS DISTINCT FROM OLD.location OR NEW.public_location IS NULL THEN
        NEW.public_location := ST_Project(NEW.location, 150 + random() * 250, random() * 2 * pi())::geography;
    ELSIF NEW.public_location IS DISTINCT FROM OLD.public_location THEN
        NEW.public_location := OLD.public_location;  -- not settable by hand
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER properties_fuzz_location BEFORE INSERT OR UPDATE ON properties
    FOR EACH ROW EXECUTE FUNCTION properties_fuzz_location();

CREATE FUNCTION properties_set_slug() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.slug IS NULL OR NEW.slug = '' THEN
        NEW.slug := slugify(NEW.name || '-' || NEW.locality) || '-' || substr(md5(NEW.id::text), 1, 5);
    END IF;
    RETURN NEW;
END $$;
-- Triggers fire in name order: fuzz_location, sync_locality, zz_set_slug (needs the locality).
CREATE TRIGGER properties_zz_set_slug BEFORE INSERT OR UPDATE OF slug ON properties
    FOR EACH ROW EXECUTE FUNCTION properties_set_slug();

UPDATE properties SET public_location = NULL WHERE location IS NOT NULL;  -- trigger fuzzes
UPDATE properties SET slug = NULL;                                         -- trigger sets
-- Kept in step with location by the trigger; never more than 450 m from the real point.
ALTER TABLE properties ADD CONSTRAINT public_location_near_real CHECK (
    (location IS NULL) = (public_location IS NULL)
    AND (location IS NULL OR ST_DWithin(location, public_location, 450)));
ALTER TABLE properties ALTER COLUMN slug SET NOT NULL,
    ADD CONSTRAINT properties_slug_format CHECK (slug = slugify(slug) AND length(slug) BETWEEN 3 AND 120);
CREATE UNIQUE INDEX properties_slug_key ON properties (slug);
CREATE INDEX properties_public_location_gix ON properties USING gist (public_location);
CREATE INDEX properties_name_trgm ON properties USING gin (lower(name) gin_trgm_ops);

-- Derived availability with the design's status words ------------------------------------------

CREATE VIEW bed_availability AS
SELECT b.id AS bed_id, b.label AS bed_label, r.id AS room_id, r.label AS room_label, r.floor,
       r.property_id, r.sharing, r.ac, r.attached_bath, r.monthly_rent_paise,
       coalesce(r.deposit_paise, r.monthly_rent_paise) AS deposit_paise,
       s.id AS stay_id,
       CASE WHEN NOT b.active                    THEN 'repair'
            WHEN s.id IS NULL                    THEN 'available'
            WHEN s.notice_given_on IS NOT NULL   THEN 'on_notice'
            ELSE 'occupied' END AS status,
       CASE WHEN NOT b.active                    THEN NULL
            WHEN s.id IS NULL                    THEN current_date
            WHEN s.notice_given_on IS NOT NULL
                 THEN greatest(current_date + 1, s.notice_given_on + p.notice_days)
            END AS available_from
FROM beds b
JOIN rooms r      ON r.id = b.room_id
JOIN properties p ON p.id = r.property_id
LEFT JOIN stays s ON s.bed_id = b.id AND s.move_out_date IS NULL;

-- Shortlist ---------------------------------------------------------------------------------------

CREATE TABLE shortlists (
    user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    property_id  uuid NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
    created_at   timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, property_id)
);
CREATE INDEX ON shortlists (user_id, created_at DESC);

-- Integration health ------------------------------------------------------------------------------
-- One row per call outcome worth knowing (success sampled, every failure). `code` is a short error
-- class (http_403, timeout, not_configured), never a payload, key or personal data.

CREATE TABLE integration_events (
    id        bigserial PRIMARY KEY,
    service   text NOT NULL CHECK (service ~ '^[a-z_]+$'),     -- maps, sms, whatsapp, email, ...
    adapter   text NOT NULL CHECK (adapter ~ '^[a-z0-9_]+$'),  -- google, ola, simulated, ...
    ok        boolean NOT NULL,
    code      text CHECK (code ~ '^[a-z0-9_]{1,40}$'),
    at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON integration_events (service, at DESC);
