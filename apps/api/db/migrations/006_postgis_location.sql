-- 006_postgis_location: properties get a real geography point (WGS 84) with a GIST index,
-- replacing the lat/lng numeric pair. Enables "beds available near X" with ST_DWithin.
-- Privacy: the exact point is never returned by public endpoints (locality only until a
-- visit or booking is accepted; see CLAUDE.md).
CREATE EXTENSION IF NOT EXISTS postgis;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM properties WHERE (lat IS NULL) <> (lng IS NULL)) THEN
        RAISE EXCEPTION 'properties with only one of lat/lng set; fix them before migrating';
    END IF;
END $$;

ALTER TABLE properties ADD COLUMN location geography(Point, 4326);

UPDATE properties
SET location = ST_SetSRID(ST_MakePoint(lng::float8, lat::float8), 4326)::geography
WHERE lat IS NOT NULL AND lng IS NOT NULL;

ALTER TABLE properties DROP COLUMN lat, DROP COLUMN lng;

CREATE INDEX properties_location_gix ON properties USING gist (location);
