-- At most 20 listing photos per property (Srini, 2026-12-11). The apps already stop at 20 (owner Photos,
-- web Listing & photos "n of 20"); the database now refuses the 21st, whatever the client.
-- Every listing photo counts, whatever its status: the owner sees pending and rejected ones too and removes them.
-- Properties already over 20 (local test data only) keep their photos; only a new one is refused.

CREATE FUNCTION listing_photo_limit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'UPDATE' AND OLD.property_id IS NOT DISTINCT FROM NEW.property_id AND OLD.purpose = NEW.purpose THEN
        RETURN NEW;  -- not a new photo for this property
    END IF;
    -- One writer per property at a time, so two uploads can't both take the 20th place.
    PERFORM 1 FROM properties WHERE id = NEW.property_id FOR UPDATE;
    IF (SELECT count(*) FROM photos
        WHERE property_id = NEW.property_id AND purpose = 'listing_photo' AND id <> NEW.id) >= 20 THEN
        RAISE EXCEPTION 'a property has at most 20 listing photos'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'listing_photo_limit';
    END IF;
    RETURN NEW;
END $$;

CREATE TRIGGER listing_photo_limit
    BEFORE INSERT OR UPDATE OF property_id, purpose ON photos
    FOR EACH ROW
    WHEN (NEW.purpose = 'listing_photo' AND NEW.property_id IS NOT NULL)
    EXECUTE FUNCTION listing_photo_limit();
