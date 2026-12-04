-- 032_waitlist_saved_places: part A2 of the search/listing redesign. Personal data (who wants what, and a
-- place they chose), so it is kept small and deleted with the account.
--   * room_waitlist: "Notify me" on a full room type. When a bed opens, the worker sends one notice
--     (notify(), the outbox) and records it; at most 3 notices, then the entry stays quiet.
--   * saved_places: a logged-in person's saved "Distance from" places (office, college), 5 at most. A point is
--     stored rounded to 3 decimals (~100 m); a locality or landmark by its slug.

CREATE TABLE room_waitlist (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id         uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    property_id     uuid NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
    sharing         smallint NOT NULL CHECK (sharing BETWEEN 1 AND 12),
    ac              boolean NOT NULL,
    attached_bath   boolean NOT NULL,
    notices_sent    smallint NOT NULL DEFAULT 0 CHECK (notices_sent BETWEEN 0 AND 3),
    was_available   boolean NOT NULL DEFAULT false,  -- a notice goes out when this turns true, not every run
    last_notified_at timestamptz,
    created_at      timestamptz NOT NULL DEFAULT now(),
    UNIQUE (user_id, property_id, sharing, ac, attached_bath)
);
CREATE INDEX room_waitlist_active ON room_waitlist (property_id) WHERE notices_sent < 3;

CREATE TABLE saved_places (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    city_slug     text NOT NULL REFERENCES cities(slug),
    label         text NOT NULL CHECK (length(trim(label)) BETWEEN 2 AND 80),
    locality_slug text,
    landmark_slug text,
    lat           numeric(6, 3) CHECK (lat BETWEEN 6 AND 37),
    lng           numeric(6, 3) CHECK (lng BETWEEN 68 AND 98),
    created_at    timestamptz NOT NULL DEFAULT now(),
    CHECK (num_nonnulls(locality_slug, landmark_slug, lat) = 1),
    CHECK ((lat IS NULL) = (lng IS NULL))
);
CREATE INDEX saved_places_user ON saved_places (user_id, created_at);

CREATE FUNCTION saved_places_limit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF (SELECT count(*) FROM saved_places WHERE user_id = NEW.user_id) >= 5 THEN
        RAISE EXCEPTION 'saved_places: at most 5 per person' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER saved_places_limit BEFORE INSERT ON saved_places
    FOR EACH ROW EXECUTE FUNCTION saved_places_limit();
