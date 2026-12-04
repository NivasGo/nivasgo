-- "Notify me" is for the exact room type the listing shows. The listing groups beds by sharing, AC, bathroom
-- AND rent (app/listings.py), so a property can show a full room next to a room with the same sharing/AC/bath
-- at another rent. Keyed without rent, the full one's "Notify me" was refused (beds_available) because of the
-- other room (Orchid House in the demo data). rent_paise NULL = any rent (requests made before this).
ALTER TABLE room_waitlist ADD COLUMN rent_paise bigint CHECK (rent_paise > 0);

DO $$
DECLARE c text;
BEGIN
    SELECT conname INTO c FROM pg_constraint
    WHERE conrelid = 'room_waitlist'::regclass AND contype = 'u';
    EXECUTE format('ALTER TABLE room_waitlist DROP CONSTRAINT %I', c);
END $$;

ALTER TABLE room_waitlist ADD CONSTRAINT room_waitlist_one_per_room_type
    UNIQUE NULLS NOT DISTINCT (user_id, property_id, sharing, ac, attached_bath, rent_paise);
