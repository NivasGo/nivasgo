-- 001_core: operators, users, inventory (property > room > bed), residents, stays.
-- Design rule: vacancy is NEVER stored. It is derived from open stays.

CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TYPE user_role       AS ENUM ('owner', 'warden', 'staff', 'platform_admin');
CREATE TYPE gender_policy   AS ENUM ('boys', 'girls', 'coed');
CREATE TYPE id_doc_type     AS ENUM ('aadhaar', 'passport', 'voter_id', 'driving_licence', 'pan');
CREATE TYPE verify_status   AS ENUM ('not_started', 'submitted', 'verified', 'rejected');

-- An operator is the business that runs one or more PGs (multi-tenant boundary).
CREATE TABLE operators (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name        text NOT NULL,
    phone       text NOT NULL,
    language    text NOT NULL DEFAULT 'te' CHECK (language IN ('te', 'en', 'hi')),
    created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE app_users (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    operator_id  uuid REFERENCES operators(id),          -- NULL only for platform_admin
    name         text NOT NULL,
    phone        text NOT NULL UNIQUE,                   -- E.164, e.g. +919876543210
    role         user_role NOT NULL,
    active       boolean NOT NULL DEFAULT true,
    created_at   timestamptz NOT NULL DEFAULT now(),
    CHECK (role = 'platform_admin' OR operator_id IS NOT NULL)
);

CREATE TABLE api_tokens (
    token_sha256 text PRIMARY KEY,
    user_id      uuid NOT NULL REFERENCES app_users(id),
    created_at   timestamptz NOT NULL DEFAULT now(),
    revoked_at   timestamptz
);

CREATE TABLE properties (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    operator_id    uuid NOT NULL REFERENCES operators(id),
    name           text NOT NULL,
    gender_policy  gender_policy NOT NULL,
    address        text NOT NULL,
    locality       text NOT NULL,                 -- e.g. 'Gachibowli', 'Ameerpet'
    city           text NOT NULL,                 -- e.g. 'Hyderabad', 'Vijayawada'
    lat            numeric(9,6),
    lng            numeric(9,6),
    food_included  boolean NOT NULL DEFAULT true,
    listed         boolean NOT NULL DEFAULT true, -- owner can hide from public search
    created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON properties (city, locality);

CREATE TABLE rooms (
    id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    property_id         uuid NOT NULL REFERENCES properties(id),
    floor               int  NOT NULL DEFAULT 0,
    label               text NOT NULL,            -- '204'
    sharing             int  NOT NULL CHECK (sharing BETWEEN 1 AND 8),
    ac                  boolean NOT NULL DEFAULT false,
    attached_bath       boolean NOT NULL DEFAULT false,
    monthly_rent_paise  bigint NOT NULL CHECK (monthly_rent_paise > 0),  -- per bed
    UNIQUE (property_id, label)
);

CREATE TABLE beds (
    id       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    room_id  uuid NOT NULL REFERENCES rooms(id),
    label    text NOT NULL,                       -- 'A', 'B' ...
    active   boolean NOT NULL DEFAULT true,       -- false = under repair / not rentable
    UNIQUE (room_id, label)
);

-- Residents: privacy by design. Full Aadhaar numbers are never stored.
CREATE TABLE residents (
    id                       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    operator_id              uuid NOT NULL REFERENCES operators(id),
    full_name                text NOT NULL,
    phone                    text NOT NULL,
    gender                   text NOT NULL CHECK (gender IN ('female', 'male', 'other')),
    id_type                  id_doc_type NOT NULL,
    id_masked                text NOT NULL,       -- e.g. 'XXXX-XXXX-1234'
    id_reference             text,                -- DigiLocker / offline-KYC reference, not the number
    permanent_address        text NOT NULL,
    occupation               text,                -- 'IT employee', 'Student', ...
    employer_or_institute    text,
    emergency_contact_name   text NOT NULL,
    emergency_contact_phone  text NOT NULL,
    police_verification      verify_status NOT NULL DEFAULT 'not_started',
    consent_version          text NOT NULL,       -- which privacy notice they accepted
    consent_at               timestamptz NOT NULL,
    created_at               timestamptz NOT NULL DEFAULT now(),
    UNIQUE (operator_id, phone),
    -- Reject anything that looks like an unmasked 12-digit Aadhaar number.
    CONSTRAINT id_must_be_masked CHECK (
        regexp_replace(id_masked, '[\s-]', '', 'g') !~ '^[0-9]{12}$'
        AND id_masked ~ '[Xx*]'
    )
);

CREATE TABLE stays (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    bed_id          uuid NOT NULL REFERENCES beds(id),
    resident_id     uuid NOT NULL REFERENCES residents(id),
    check_in        date NOT NULL,
    check_out       date,                          -- NULL = currently staying
    rent_paise      bigint NOT NULL CHECK (rent_paise > 0),
    deposit_paise   bigint NOT NULL DEFAULT 0 CHECK (deposit_paise >= 0),
    notice_given_on date,
    created_by      uuid REFERENCES app_users(id),
    created_at      timestamptz NOT NULL DEFAULT now(),
    closed_at       timestamptz,
    CHECK (check_out IS NULL OR check_out >= check_in),
    -- A bed can never be double-booked, even historically.
    CONSTRAINT no_overlapping_stays_per_bed EXCLUDE USING gist (
        bed_id WITH =,
        daterange(check_in, coalesce(check_out, 'infinity'::date), '[)') WITH &&
    )
);
-- A resident can only have one open stay at a time.
CREATE UNIQUE INDEX one_open_stay_per_resident ON stays (resident_id) WHERE check_out IS NULL;
CREATE INDEX ON stays (bed_id) WHERE check_out IS NULL;

-- Owner (or bot) confirmations that the derived vacancy is accurate.
CREATE TABLE vacancy_confirmations (
    id            bigserial PRIMARY KEY,
    property_id   uuid NOT NULL REFERENCES properties(id),
    confirmed_at  timestamptz NOT NULL DEFAULT now(),
    via           text NOT NULL CHECK (via IN ('whatsapp', 'web', 'field_agent')),
    confirmed_by  uuid REFERENCES app_users(id)
);
CREATE INDEX ON vacancy_confirmations (property_id, confirmed_at DESC);

-- Derived bed status. Today's date in IST decides who is "in" a bed.
CREATE VIEW bed_status AS
SELECT b.id AS bed_id, b.label AS bed_label, r.id AS room_id, r.label AS room_label,
       r.floor, r.sharing, r.ac, r.attached_bath, r.monthly_rent_paise,
       p.id AS property_id, b.active,
       s.id AS stay_id, s.resident_id,
       CASE WHEN NOT b.active THEN 'inactive'
            WHEN s.id IS NULL THEN 'vacant'
            ELSE 'occupied' END AS status
FROM beds b
JOIN rooms r      ON r.id = b.room_id
JOIN properties p ON p.id = r.property_id
LEFT JOIN stays s ON s.bed_id = b.id AND s.check_out IS NULL;

-- Freshness = most recent of: an explicit confirmation, or any stay event.
CREATE VIEW property_vacancy AS
WITH activity AS (
    SELECT r.property_id, max(greatest(s.created_at, coalesce(s.closed_at, s.created_at))) AS last_event
    FROM stays s JOIN beds b ON b.id = s.bed_id JOIN rooms r ON r.id = b.room_id
    GROUP BY r.property_id
), confirm AS (
    SELECT property_id, max(confirmed_at) AS last_confirmed
    FROM vacancy_confirmations GROUP BY property_id
)
SELECT p.id AS property_id,
       count(*) FILTER (WHERE bs.status = 'vacant')   AS vacant_beds,
       count(*) FILTER (WHERE bs.status = 'occupied') AS occupied_beds,
       greatest(a.last_event, c.last_confirmed)        AS last_verified_at,
       coalesce(greatest(a.last_event, c.last_confirmed) > now() - interval '7 days', false) AS is_fresh
FROM properties p
LEFT JOIN bed_status bs ON bs.property_id = p.id
LEFT JOIN activity a    ON a.property_id = p.id
LEFT JOIN confirm c     ON c.property_id = p.id
GROUP BY p.id, a.last_event, c.last_confirmed;

-- Every read/export of resident data and every sensitive change is logged.
CREATE TABLE audit_log (
    id          bigserial PRIMARY KEY,
    at          timestamptz NOT NULL DEFAULT now(),
    actor_id    uuid REFERENCES app_users(id),
    action      text NOT NULL,          -- 'export.form_a', 'resident.read', 'stay.check_out' ...
    entity      text NOT NULL,
    entity_id   text,
    detail      jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX ON audit_log (entity, entity_id);
