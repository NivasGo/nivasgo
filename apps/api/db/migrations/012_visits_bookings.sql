-- Phase 4: visits, booking requests, bed holds.
--   * visits and bookings with allowed status transitions enforced by triggers (the database is the
--     rule engine) and an append-only event history (request_events) for timelines and audits.
--   * bed_claims: one row per stay and per active hold, with ONE exclusion constraint, so a bed can
--     never be both held for a booking and occupied (or held twice) at the same time.
--   * a held bed is not available (bed_availability / bed_status show 'held').

ALTER TABLE properties
    ADD COLUMN booking_amount_paise bigint NOT NULL DEFAULT 200000 CHECK (booking_amount_paise >= 0),
    ADD COLUMN contact_phone        text CHECK (contact_phone ~ '^\+91[6-9][0-9]{9}$'),  -- shown after acceptance
    ADD COLUMN video_visits         boolean NOT NULL DEFAULT true;

-- Owner's visiting hours. ISO weekday: 1 = Monday ... 7 = Sunday. No rows = default hours (app).
CREATE TABLE property_visit_hours (
    property_id  uuid NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
    weekday      smallint NOT NULL CHECK (weekday BETWEEN 1 AND 7),
    starts       time NOT NULL,
    ends         time NOT NULL CHECK (ends > starts),
    PRIMARY KEY (property_id, weekday, starts)
);

-- Visits -----------------------------------------------------------------------------------------

CREATE TYPE visit_status AS ENUM ('requested', 'confirmed', 'new_time_proposed', 'completed', 'declined',
                                  'expired', 'cancelled');
CREATE TYPE visit_mode AS ENUM ('in_person', 'video');

CREATE TABLE visits (
    id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    property_id       uuid NOT NULL REFERENCES properties(id),
    tenant_user_id    uuid NOT NULL REFERENCES users(id),
    status            visit_status NOT NULL DEFAULT 'requested',
    mode              visit_mode NOT NULL DEFAULT 'in_person',
    slot_at           timestamptz NOT NULL,
    proposed_slot_at  timestamptz,
    note              text CHECK (length(note) <= 300),
    decline_reason    text,
    cancel_reason     text,
    respond_by        timestamptz NOT NULL,
    created_at        timestamptz NOT NULL DEFAULT now(),
    updated_at        timestamptz NOT NULL DEFAULT now(),
    -- "Always give the reason".
    CONSTRAINT visit_decline_has_reason CHECK (status <> 'declined' OR length(trim(coalesce(decline_reason, ''))) >= 3),
    CONSTRAINT visit_proposal_has_time CHECK (status <> 'new_time_proposed' OR proposed_slot_at IS NOT NULL)
);
CREATE UNIQUE INDEX one_open_visit_per_tenant_property ON visits (tenant_user_id, property_id)
    WHERE status IN ('requested', 'confirmed', 'new_time_proposed');
CREATE INDEX ON visits (property_id, status);
CREATE INDEX ON visits (tenant_user_id, created_at DESC);
CREATE INDEX ON visits (status, respond_by) WHERE status IN ('requested', 'new_time_proposed');

-- Bookings ---------------------------------------------------------------------------------------

CREATE TYPE booking_status AS ENUM ('requested', 'accepted', 'confirmed', 'moved_in', 'moved_out', 'declined',
                                    'expired', 'cancelled');

CREATE TABLE bookings (
    id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    property_id            uuid NOT NULL REFERENCES properties(id),
    tenant_user_id         uuid NOT NULL REFERENCES users(id),
    status                 booking_status NOT NULL DEFAULT 'requested',
    -- What was asked for, frozen at request time.
    sharing                int NOT NULL CHECK (sharing BETWEEN 1 AND 8),
    ac                     boolean NOT NULL,
    attached_bath          boolean NOT NULL,
    rent_paise             bigint NOT NULL CHECK (rent_paise > 0),
    deposit_paise          bigint NOT NULL CHECK (deposit_paise >= 0),
    booking_amount_paise   bigint NOT NULL CHECK (booking_amount_paise >= 0),
    move_in_date           date NOT NULL,
    stay_months            int NOT NULL CHECK (stay_months IN (1, 3, 6, 12)),
    note                   text CHECK (length(note) <= 300),
    -- Shared with this owner by the tenant's explicit consent (consent_shared_at).
    tenant_name            text NOT NULL CHECK (length(tenant_name) BETWEEN 1 AND 80),
    occupation             text CHECK (length(occupation) <= 60),
    employer_or_institute  text CHECK (length(employer_or_institute) <= 80),
    consent_shared_at      timestamptz NOT NULL,
    bed_id                 uuid REFERENCES beds(id),
    respond_by             timestamptz NOT NULL,
    hold_expires_at        timestamptz,
    accepted_at            timestamptz,
    confirmed_at           timestamptz,
    paid_reference         text CHECK (length(paid_reference) <= 80),
    stay_id                uuid REFERENCES stays(id),
    decline_reason         text,
    cancel_reason          text,
    cancelled_by           text CHECK (cancelled_by IN ('tenant', 'owner', 'system')),
    created_at             timestamptz NOT NULL DEFAULT now(),
    updated_at             timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT booking_has_bed_once_accepted CHECK (
        status IN ('requested', 'declined', 'expired', 'cancelled') OR bed_id IS NOT NULL),
    CONSTRAINT booking_decline_has_reason CHECK (
        status <> 'declined' OR length(trim(coalesce(decline_reason, ''))) >= 3),
    CONSTRAINT booking_cancel_has_reason CHECK (
        status <> 'cancelled' OR length(trim(coalesce(cancel_reason, ''))) >= 3),
    CONSTRAINT booking_moved_in_has_stay CHECK (status NOT IN ('moved_in', 'moved_out') OR stay_id IS NOT NULL)
);
CREATE UNIQUE INDEX one_open_booking_per_tenant_property ON bookings (tenant_user_id, property_id)
    WHERE status IN ('requested', 'accepted', 'confirmed');
CREATE INDEX ON bookings (property_id, status);
CREATE INDEX ON bookings (tenant_user_id, created_at DESC);
CREATE INDEX ON bookings (status, respond_by) WHERE status = 'requested';
CREATE INDEX ON bookings (status, hold_expires_at) WHERE status = 'accepted';

-- Transitions (anything else raises) --------------------------------------------------------------

CREATE TABLE request_transitions (
    kind  text NOT NULL CHECK (kind IN ('visit', 'booking')),
    from_status text NOT NULL,
    to_status   text NOT NULL,
    PRIMARY KEY (kind, from_status, to_status)
);
INSERT INTO request_transitions VALUES
  ('visit', 'requested', 'confirmed'), ('visit', 'requested', 'new_time_proposed'),
  ('visit', 'requested', 'declined'), ('visit', 'requested', 'expired'), ('visit', 'requested', 'cancelled'),
  ('visit', 'new_time_proposed', 'confirmed'), ('visit', 'new_time_proposed', 'requested'),
  ('visit', 'new_time_proposed', 'declined'), ('visit', 'new_time_proposed', 'expired'),
  ('visit', 'new_time_proposed', 'cancelled'),
  ('visit', 'confirmed', 'completed'), ('visit', 'confirmed', 'cancelled'),
  ('visit', 'confirmed', 'new_time_proposed'),
  ('booking', 'requested', 'accepted'), ('booking', 'requested', 'declined'),
  ('booking', 'requested', 'expired'), ('booking', 'requested', 'cancelled'),
  ('booking', 'accepted', 'confirmed'), ('booking', 'accepted', 'expired'), ('booking', 'accepted', 'cancelled'),
  ('booking', 'confirmed', 'moved_in'), ('booking', 'confirmed', 'cancelled'),
  ('booking', 'moved_in', 'moved_out');

CREATE TABLE request_events (
    id             bigserial PRIMARY KEY,
    visit_id       uuid REFERENCES visits(id),
    booking_id     uuid REFERENCES bookings(id),
    status         text NOT NULL,
    at             timestamptz NOT NULL DEFAULT now(),
    actor_user_id  uuid REFERENCES users(id),     -- NULL = system (expiry job)
    CHECK ((visit_id IS NULL) <> (booking_id IS NULL))
);
CREATE INDEX ON request_events (visit_id, id);
CREATE INDEX ON request_events (booking_id, id);

CREATE FUNCTION forbid_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'raise_exception';
END $$;
CREATE TRIGGER request_events_append_only BEFORE UPDATE OR DELETE ON request_events
    FOR EACH ROW EXECUTE FUNCTION forbid_change();

-- The acting user for the event row comes from `SET LOCAL nivasgo.actor = '<uuid>'` (app/requests.py).
CREATE FUNCTION request_status_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    v_kind text := CASE TG_TABLE_NAME WHEN 'visits' THEN 'visit' ELSE 'booking' END;
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW.status::text <> 'requested' THEN
            RAISE EXCEPTION 'new % must start as requested', v_kind USING ERRCODE = 'check_violation',
                CONSTRAINT = 'request_status_transition';
        END IF;
    ELSIF NEW.status IS DISTINCT FROM OLD.status THEN
        IF NOT EXISTS (SELECT 1 FROM request_transitions t WHERE t.kind = v_kind
                       AND t.from_status = OLD.status::text AND t.to_status = NEW.status::text) THEN
            RAISE EXCEPTION '% cannot go from % to %', v_kind, OLD.status, NEW.status
                USING ERRCODE = 'check_violation', CONSTRAINT = 'request_status_transition';
        END IF;
    END IF;
    NEW.updated_at := now();
    RETURN NEW;
END $$;

CREATE FUNCTION visits_status_log() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'INSERT' OR NEW.status IS DISTINCT FROM OLD.status OR NEW.slot_at IS DISTINCT FROM OLD.slot_at THEN
        INSERT INTO request_events (visit_id, status, actor_user_id)
        VALUES (NEW.id, NEW.status::text, nullif(current_setting('nivasgo.actor', true), '')::uuid);
    END IF;
    RETURN NULL;
END $$;

CREATE FUNCTION bookings_status_log() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'INSERT' OR NEW.status IS DISTINCT FROM OLD.status THEN
        INSERT INTO request_events (booking_id, status, actor_user_id)
        VALUES (NEW.id, NEW.status::text, nullif(current_setting('nivasgo.actor', true), '')::uuid);
    END IF;
    RETURN NULL;
END $$;

CREATE TRIGGER visits_status_guard BEFORE INSERT OR UPDATE ON visits
    FOR EACH ROW EXECUTE FUNCTION request_status_guard();
CREATE TRIGGER visits_status_log AFTER INSERT OR UPDATE ON visits
    FOR EACH ROW EXECUTE FUNCTION visits_status_log();
CREATE TRIGGER bookings_status_guard BEFORE INSERT OR UPDATE ON bookings
    FOR EACH ROW EXECUTE FUNCTION request_status_guard();
CREATE TRIGGER bookings_status_log AFTER INSERT OR UPDATE ON bookings
    FOR EACH ROW EXECUTE FUNCTION bookings_status_log();

-- Bed holds and the single exclusion constraint ----------------------------------------------------

CREATE TABLE bed_holds (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    bed_id          uuid NOT NULL REFERENCES beds(id),
    booking_id      uuid NOT NULL UNIQUE REFERENCES bookings(id),
    created_at      timestamptz NOT NULL DEFAULT now(),
    released_at     timestamptz,
    release_reason  text CHECK (release_reason IN ('expired', 'declined', 'cancelled', 'moved_in'))
);
CREATE UNIQUE INDEX one_active_hold_per_bed ON bed_holds (bed_id) WHERE released_at IS NULL;

-- Stays and active holds both claim a bed for a date range. A hold claims [today, infinity) until
-- it is released; converting a hold into a stay releases the hold first (same transaction).
CREATE TABLE bed_claims (
    bed_id    uuid NOT NULL REFERENCES beds(id),
    during    daterange NOT NULL,
    stay_id   uuid UNIQUE REFERENCES stays(id) ON DELETE CASCADE,
    hold_id   uuid UNIQUE REFERENCES bed_holds(id),
    CHECK ((stay_id IS NULL) <> (hold_id IS NULL)),
    CONSTRAINT bed_claims_no_overlap EXCLUDE USING gist (bed_id WITH =, during WITH &&)
);

INSERT INTO bed_claims (bed_id, during, stay_id)
SELECT bed_id, daterange(move_in_date, coalesce(move_out_date, 'infinity'::date), '[)'), id FROM stays
WHERE coalesce(move_out_date, 'infinity'::date) > move_in_date;

CREATE FUNCTION stays_claim() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    DELETE FROM bed_claims WHERE stay_id = NEW.id;
    IF coalesce(NEW.move_out_date, 'infinity'::date) > NEW.move_in_date THEN
        INSERT INTO bed_claims (bed_id, during, stay_id)
        VALUES (NEW.bed_id, daterange(NEW.move_in_date, coalesce(NEW.move_out_date, 'infinity'::date), '[)'), NEW.id);
    END IF;
    RETURN NULL;
END $$;
CREATE TRIGGER stays_claim AFTER INSERT OR UPDATE OF bed_id, move_in_date, move_out_date ON stays
    FOR EACH ROW EXECUTE FUNCTION stays_claim();

CREATE FUNCTION holds_claim() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'INSERT' AND NEW.released_at IS NULL THEN
        INSERT INTO bed_claims (bed_id, during, hold_id)
        VALUES (NEW.bed_id, daterange((now() AT TIME ZONE 'Asia/Kolkata')::date, 'infinity'::date, '[)'), NEW.id);
    ELSIF TG_OP = 'UPDATE' AND NEW.released_at IS NOT NULL AND OLD.released_at IS NULL THEN
        DELETE FROM bed_claims WHERE hold_id = NEW.id;
    ELSIF TG_OP = 'UPDATE' AND (NEW.bed_id <> OLD.bed_id OR (OLD.released_at IS NOT NULL AND NEW.released_at IS NULL)) THEN
        RAISE EXCEPTION 'a hold cannot move or be re-opened' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NULL;
END $$;
CREATE TRIGGER holds_claim AFTER INSERT OR UPDATE ON bed_holds
    FOR EACH ROW EXECUTE FUNCTION holds_claim();

-- Availability views learn about holds -------------------------------------------------------------

CREATE OR REPLACE VIEW bed_availability AS
SELECT b.id AS bed_id, b.label AS bed_label, r.id AS room_id, r.label AS room_label, r.floor,
       r.property_id, r.sharing, r.ac, r.attached_bath, r.monthly_rent_paise,
       coalesce(r.deposit_paise, r.monthly_rent_paise) AS deposit_paise,
       s.id AS stay_id,
       CASE WHEN NOT b.active                    THEN 'repair'
            WHEN s.id IS NOT NULL AND s.notice_given_on IS NOT NULL THEN 'on_notice'
            WHEN s.id IS NOT NULL                THEN 'occupied'
            WHEN h.id IS NOT NULL                THEN 'held'
            ELSE 'available' END AS status,
       CASE WHEN NOT b.active OR h.id IS NOT NULL THEN NULL
            WHEN s.id IS NULL                    THEN current_date
            WHEN s.notice_given_on IS NOT NULL
                 THEN greatest(current_date + 1, s.notice_given_on + p.notice_days)
            END AS available_from
FROM beds b
JOIN rooms r      ON r.id = b.room_id
JOIN properties p ON p.id = r.property_id
LEFT JOIN stays s ON s.bed_id = b.id AND s.move_out_date IS NULL
LEFT JOIN bed_holds h ON h.bed_id = b.id AND h.released_at IS NULL;

CREATE OR REPLACE VIEW bed_status AS
SELECT b.id AS bed_id, b.label AS bed_label, r.id AS room_id, r.label AS room_label,
       r.floor, r.sharing, r.ac, r.attached_bath, r.monthly_rent_paise,
       p.id AS property_id, b.active,
       s.id AS stay_id, s.resident_id,
       CASE WHEN NOT b.active THEN 'inactive'
            WHEN s.id IS NOT NULL THEN 'occupied'
            WHEN EXISTS (SELECT 1 FROM bed_holds h WHERE h.bed_id = b.id AND h.released_at IS NULL) THEN 'held'
            ELSE 'vacant' END AS status
FROM beds b
JOIN rooms r      ON r.id = b.room_id
JOIN properties p ON p.id = r.property_id
LEFT JOIN stays s ON s.bed_id = b.id AND s.move_out_date IS NULL;
