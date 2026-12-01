-- 007_property_photos: listing photos. Files live in Cloudflare R2 (MinIO locally); this table
-- stores the object key, never a public URL. Every stored file has been through the photo
-- pipeline (app/photos.py): EXIF/location stripped, resized, re-encoded as JPEG.

CREATE TYPE photo_status AS ENUM ('pending', 'approved', 'rejected');
CREATE TYPE photo_label  AS ENUM ('room', 'bathroom', 'food', 'building', 'other');

CREATE TABLE property_photos (
    id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    property_id       uuid NOT NULL REFERENCES properties(id),
    storage_key       text NOT NULL UNIQUE,          -- object key in the bucket
    label             photo_label NOT NULL,
    status            photo_status NOT NULL DEFAULT 'pending',
    rejection_reason  text,
    width             int NOT NULL CHECK (width > 0),
    height            int NOT NULL CHECK (height > 0),
    sort_order        int NOT NULL DEFAULT 0,
    is_demo           boolean NOT NULL DEFAULT false, -- seed/demo only; blocked in production
    uploaded_by       uuid NOT NULL REFERENCES app_users(id),
    created_at        timestamptz NOT NULL DEFAULT now(),
    -- "Always give the reason": a rejection without one is not allowed.
    CHECK (status <> 'rejected' OR length(trim(coalesce(rejection_reason, ''))) >= 5)
);
CREATE INDEX ON property_photos (property_id, sort_order);

-- Demo photos (Unsplash placeholders, see docs/design/photos/CREDITS.md) must never reach
-- production. Production databases run:  ALTER DATABASE <db> SET nivasgo.environment = 'production';
CREATE FUNCTION forbid_demo_photos_in_production() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.is_demo AND current_setting('nivasgo.environment', true) = 'production' THEN
        RAISE EXCEPTION 'demo photos are not allowed in production'
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END $$;

CREATE TRIGGER property_photos_no_demo_in_production
    BEFORE INSERT OR UPDATE ON property_photos
    FOR EACH ROW EXECUTE FUNCTION forbid_demo_photos_in_production();
