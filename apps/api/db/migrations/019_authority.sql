-- 019_authority: authority access (docs/adr/0023). Police and officials see compliance for the hostels in
-- their jurisdiction (no personal data). Resident data only through a request with a legal reference,
-- approved by two different NivasGo officers, read-only and for a fixed 24 or 72 hours. Every view and
-- export is logged; exports are watermarked; a monthly transparency report is published.

-- Organisations (the table exists since 008 as a stub). `jurisdiction` stays the display name
-- ("Madhapur Zone"); the area itself is the set of localities below.
ALTER TABLE authority_orgs
    ADD COLUMN city_slug   text REFERENCES cities(slug),
    ADD COLUMN active      boolean NOT NULL DEFAULT true,
    ADD COLUMN created_by  uuid REFERENCES users(id),
    ADD CONSTRAINT authority_org_name_present CHECK (length(btrim(name)) >= 3),
    ADD CONSTRAINT authority_org_jurisdiction_present CHECK (length(btrim(jurisdiction)) >= 3);

-- A jurisdiction is a set of localities. A hostel is in it when its locality is.
CREATE TABLE authority_jurisdictions (
    org_id       uuid NOT NULL REFERENCES authority_orgs(id),
    locality_id  uuid NOT NULL REFERENCES localities(id),
    added_by     uuid REFERENCES users(id),
    added_at     timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (org_id, locality_id)
);
CREATE INDEX ON authority_jurisdictions (locality_id);

CREATE VIEW authority_properties AS
    SELECT j.org_id, p.id AS property_id
    FROM authority_jurisdictions j JOIN properties p ON p.locality_id = j.locality_id;

-- Requests for resident data. REQ-<number> is what officers and our team quote.
CREATE SEQUENCE authority_request_number START 1001;
CREATE TABLE authority_requests (
    id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    number               int NOT NULL UNIQUE DEFAULT nextval('authority_request_number'),
    org_id               uuid NOT NULL REFERENCES authority_orgs(id),
    requested_by         uuid NOT NULL REFERENCES users(id),
    scope                text NOT NULL CHECK (scope IN ('person', 'register')),
    property_id          uuid REFERENCES properties(id),
    person_name          text,
    person_phone         text CHECK (person_phone ~ '^\+91[6-9][0-9]{9}$'),
    purpose              text NOT NULL CHECK (purpose IN ('missing_person', 'investigation', 'safety_inspection')),
    legal_reference      text NOT NULL CHECK (length(btrim(legal_reference)) BETWEEN 5 AND 300),
    access_hours         int NOT NULL CHECK (access_hours IN (24, 72)),
    confidential         boolean NOT NULL DEFAULT false,
    confidential_reason  text,
    status               text NOT NULL DEFAULT 'requested'
                         CHECK (status IN ('requested', 'approved', 'rejected', 'revoked', 'expired')),
    requested_at         timestamptz NOT NULL DEFAULT now(),
    approved_at          timestamptz,
    access_expires_at    timestamptz,
    closed_at            timestamptz,
    closed_by            uuid REFERENCES users(id),
    close_reason         text,
    -- A request that narrows an earlier one (several people matched a name; this adds the mobile or the
    -- hostel). Same organisation only (trigger below).
    follows_request_id   uuid REFERENCES authority_requests(id),
    -- A register request names one hostel; a person request names the person (a hostel is optional).
    CONSTRAINT authority_register_has_property CHECK (scope <> 'register' OR property_id IS NOT NULL),
    CONSTRAINT authority_person_has_name CHECK (
        scope <> 'person' OR (person_name IS NOT NULL AND length(btrim(person_name)) >= 3)),
    CONSTRAINT authority_register_names_nobody CHECK (
        scope <> 'register' OR (person_name IS NULL AND person_phone IS NULL)),
    CONSTRAINT authority_confidential_has_reason CHECK (
        NOT confidential OR length(btrim(coalesce(confidential_reason, ''))) >= 5),
    -- Access is a fixed window from the second approval.
    CONSTRAINT authority_window CHECK (
        (approved_at IS NULL) = (access_expires_at IS NULL)
        AND (access_expires_at IS NULL OR access_expires_at = approved_at + make_interval(hours => access_hours))),
    CONSTRAINT authority_approved_has_window CHECK (status <> 'approved' OR approved_at IS NOT NULL),
    CONSTRAINT authority_closed_has_reason CHECK (
        status NOT IN ('rejected', 'revoked') OR length(btrim(coalesce(close_reason, ''))) >= 5)
);
CREATE INDEX ON authority_requests (org_id, requested_at DESC);
CREATE INDEX ON authority_requests (status, requested_at);

-- The named hostel must be in the requesting organisation's jurisdiction, and a request can only follow one
-- of the same organisation.
CREATE FUNCTION authority_request_in_jurisdiction() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.follows_request_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM authority_requests WHERE id = NEW.follows_request_id AND org_id = NEW.org_id) THEN
        RAISE EXCEPTION 'A request can only follow one of the same organisation'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'authority_request_follows_own';
    END IF;
    IF NEW.property_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM authority_properties WHERE org_id = NEW.org_id AND property_id = NEW.property_id) THEN
        RAISE EXCEPTION 'The hostel is outside this organisation''s jurisdiction'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'authority_request_in_jurisdiction';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER authority_request_in_jurisdiction BEFORE INSERT OR UPDATE OF property_id, org_id, follows_request_id
    ON authority_requests FOR EACH ROW EXECUTE FUNCTION authority_request_in_jurisdiction();

-- Two-person approval: two different NivasGo platform admins, neither of them the requester. The second
-- approval opens the access window. Enforced here, not only in the API.
CREATE TABLE authority_request_approvals (
    request_id   uuid NOT NULL REFERENCES authority_requests(id),
    approver_id  uuid NOT NULL REFERENCES users(id),
    note         text CHECK (note IS NULL OR length(note) <= 500),
    approved_at  timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (request_id, approver_id)
);

CREATE FUNCTION authority_approval_rules() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    req authority_requests%ROWTYPE;
    n   int;
BEGIN
    SELECT * INTO req FROM authority_requests WHERE id = NEW.request_id FOR UPDATE;
    IF req.status <> 'requested' THEN
        RAISE EXCEPTION 'Only a waiting request can be approved'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'authority_approval_open';
    END IF;
    IF NEW.approver_id = req.requested_by THEN
        RAISE EXCEPTION 'The requester cannot approve'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'authority_approver_not_requester';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM role_grants WHERE user_id = NEW.approver_id AND role = 'platform_admin'
                   AND revoked_at IS NULL) THEN
        RAISE EXCEPTION 'Only a NivasGo platform admin can approve'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'authority_approver_is_admin';
    END IF;
    SELECT count(*) INTO n FROM authority_request_approvals WHERE request_id = NEW.request_id;
    IF n >= 2 THEN
        UPDATE authority_requests
           SET status = 'approved', approved_at = now(),
               access_expires_at = now() + make_interval(hours => access_hours)
         WHERE id = NEW.request_id;
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER authority_approval_rules AFTER INSERT ON authority_request_approvals
    FOR EACH ROW EXECUTE FUNCTION authority_approval_rules();

-- Status moves forward only, and 'approved' needs two approvals on record.
CREATE FUNCTION authority_request_transitions() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.status = OLD.status THEN
        IF NEW.approved_at IS DISTINCT FROM OLD.approved_at OR NEW.legal_reference <> OLD.legal_reference
           OR NEW.scope <> OLD.scope OR NEW.access_hours <> OLD.access_hours OR NEW.purpose <> OLD.purpose
           OR NEW.person_name IS DISTINCT FROM OLD.person_name OR NEW.person_phone IS DISTINCT FROM OLD.person_phone
           OR NEW.property_id IS DISTINCT FROM OLD.property_id
           OR NEW.follows_request_id IS DISTINCT FROM OLD.follows_request_id THEN
            RAISE EXCEPTION 'A request cannot be edited'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'authority_request_frozen';
        END IF;
        RETURN NEW;
    END IF;
    IF NOT ((OLD.status = 'requested' AND NEW.status IN ('approved', 'rejected', 'expired'))
            OR (OLD.status = 'approved' AND NEW.status IN ('revoked', 'expired'))) THEN
        RAISE EXCEPTION 'Request status cannot go from % to %', OLD.status, NEW.status
            USING ERRCODE = 'check_violation', CONSTRAINT = 'authority_request_transition';
    END IF;
    IF NEW.status = 'approved' AND (SELECT count(DISTINCT approver_id) FROM authority_request_approvals
                                    WHERE request_id = NEW.id) < 2 THEN
        RAISE EXCEPTION 'Approval needs two different officers'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'authority_two_person_approval';
    END IF;
    IF NEW.status IN ('rejected', 'revoked', 'expired') THEN
        NEW.closed_at := coalesce(NEW.closed_at, now());
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER authority_request_transitions BEFORE UPDATE ON authority_requests
    FOR EACH ROW EXECUTE FUNCTION authority_request_transitions();

-- Who was disclosed under which request, and which fields (for the owner notice and the monthly report).
-- The fields follow the purpose: a safety inspection sees who is in which bed and whether police verification
-- is done, never contact details, addresses, IDs, work or emergency contacts.
CREATE FUNCTION authority_fields_for(purpose text) RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
    SELECT CASE WHEN purpose = 'safety_inspection'
        THEN ARRAY['full_name', 'gender', 'room', 'bed', 'move_in_date', 'police_verification']
        ELSE ARRAY['full_name', 'gender', 'room', 'bed', 'move_in_date', 'police_verification', 'phone',
                   'id_type', 'id_masked', 'permanent_address', 'occupation', 'employer_or_institute',
                   'emergency_contact_name', 'emergency_contact_phone', 'move_out_date']
    END
$$;

CREATE TABLE authority_disclosures (
    request_id     uuid NOT NULL REFERENCES authority_requests(id),
    stay_id        uuid NOT NULL REFERENCES stays(id),
    property_id    uuid NOT NULL REFERENCES properties(id),
    resident_id    uuid NOT NULL REFERENCES residents(id),
    fields         text[] NOT NULL CHECK (cardinality(fields) > 0),
    first_seen_at  timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (request_id, stay_id)
);
CREATE INDEX ON authority_disclosures (property_id);

-- A disclosure never carries more fields than the purpose allows, and a request about one named person
-- discloses one resident only (several stays of that person are fine).
CREATE FUNCTION authority_disclosure_rules() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    req authority_requests%ROWTYPE;
BEGIN
    SELECT * INTO req FROM authority_requests WHERE id = NEW.request_id;
    IF NOT NEW.fields <@ authority_fields_for(req.purpose) THEN
        RAISE EXCEPTION 'More fields than the purpose allows'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'authority_disclosure_fields';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM stays WHERE id = NEW.stay_id AND resident_id = NEW.resident_id) THEN
        RAISE EXCEPTION 'The stay is not this resident''s'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'authority_disclosure_resident';
    END IF;
    IF req.scope = 'person' AND EXISTS (
        SELECT 1 FROM authority_disclosures WHERE request_id = NEW.request_id AND resident_id <> NEW.resident_id) THEN
        RAISE EXCEPTION 'A request about one person discloses one resident'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'authority_person_one_resident';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER authority_disclosure_rules BEFORE INSERT ON authority_disclosures
    FOR EACH ROW EXECUTE FUNCTION authority_disclosure_rules();

-- Every watermarked file handed to an authority user. The watermark carries the export id, so a copy
-- found elsewhere leads back here; sha256 proves which file it was.
CREATE TABLE authority_exports (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id      uuid NOT NULL REFERENCES authority_orgs(id),
    user_id     uuid NOT NULL REFERENCES users(id),
    request_id  uuid REFERENCES authority_requests(id),
    kind        text NOT NULL CHECK (kind IN ('compliance', 'residents')),
    row_count   int NOT NULL CHECK (row_count >= 0),
    sha256      text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
    created_at  timestamptz NOT NULL DEFAULT now(),
    CHECK ((kind = 'residents') = (request_id IS NOT NULL))
);
CREATE INDEX ON authority_exports (request_id);

-- Monthly transparency report: frozen counts, published once per month, never personal data.
CREATE TABLE transparency_reports (
    month         date PRIMARY KEY CHECK (extract(day FROM month) = 1),
    published_at  timestamptz NOT NULL DEFAULT now(),
    data          jsonb NOT NULL
);

-- Nothing here is ever deleted or rewritten: requests, approvals, disclosures, exports and reports are the
-- record of what authorities saw.
CREATE FUNCTION authority_records_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION '% rows are never deleted or changed', TG_TABLE_NAME
        USING ERRCODE = 'check_violation', CONSTRAINT = 'authority_records_append_only';
END $$;
CREATE TRIGGER authority_approvals_append_only BEFORE UPDATE OR DELETE ON authority_request_approvals
    FOR EACH ROW EXECUTE FUNCTION authority_records_append_only();
CREATE TRIGGER authority_disclosures_append_only BEFORE UPDATE OR DELETE ON authority_disclosures
    FOR EACH ROW EXECUTE FUNCTION authority_records_append_only();
CREATE TRIGGER authority_exports_append_only BEFORE UPDATE OR DELETE ON authority_exports
    FOR EACH ROW EXECUTE FUNCTION authority_records_append_only();
CREATE TRIGGER transparency_reports_append_only BEFORE UPDATE OR DELETE ON transparency_reports
    FOR EACH ROW EXECUTE FUNCTION authority_records_append_only();
CREATE TRIGGER authority_requests_never_deleted BEFORE DELETE ON authority_requests
    FOR EACH ROW EXECUTE FUNCTION authority_records_append_only();

-- Officer onboarding. Granting authority_user records how the officer was verified (e.g. "letter from SHO,
-- ref ..."); the API also requires a verified email on a government domain (AUTHORITY_EMAIL_DOMAINS).
-- NOT VALID: grants made before this rule keep working (and can still be revoked).
ALTER TABLE role_grants ADD COLUMN verification_note text;
ALTER TABLE role_grants ADD CONSTRAINT authority_grant_verified CHECK (
    role <> 'authority_user' OR revoked_at IS NOT NULL
    OR length(btrim(coalesce(verification_note, ''))) BETWEEN 5 AND 300) NOT VALID;

-- An officer is never also on the NivasGo team: authority_user and a platform role never sit on one person
-- at the same time. An officer also needs a verified email.
CREATE FUNCTION role_grants_authority_apart() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.revoked_at IS NOT NULL THEN
        RETURN NEW;
    END IF;
    PERFORM 1 FROM users WHERE id = NEW.user_id FOR UPDATE;  -- one grant change per person at a time
    IF NEW.role = 'authority_user' THEN
        IF EXISTS (SELECT 1 FROM role_grants WHERE user_id = NEW.user_id AND id <> NEW.id AND revoked_at IS NULL
                   AND role IN ('platform_admin', 'support', 'finance', 'moderator')) THEN
            RAISE EXCEPTION 'An authority user cannot hold a platform role'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'authority_user_no_platform_role';
        END IF;
        IF NOT EXISTS (SELECT 1 FROM users WHERE id = NEW.user_id AND email IS NOT NULL
                       AND email_verified_at IS NOT NULL) THEN
            RAISE EXCEPTION 'An authority user needs a verified email'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'authority_user_verified_email';
        END IF;
    ELSIF NEW.role IN ('platform_admin', 'support', 'finance', 'moderator') AND EXISTS (
        SELECT 1 FROM role_grants WHERE user_id = NEW.user_id AND id <> NEW.id AND revoked_at IS NULL
          AND role = 'authority_user') THEN
        RAISE EXCEPTION 'An authority user cannot hold a platform role'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'authority_user_no_platform_role';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER role_grants_authority_apart BEFORE INSERT OR UPDATE OF role, user_id, revoked_at ON role_grants
    FOR EACH ROW EXECUTE FUNCTION role_grants_authority_apart();
