-- 017: admin console (phase 8, docs/adr/0021).
--   * Compliance documents can be rejected with a reason (shown to the owner); rejected documents
--     never count towards the Safe Stay badge.
--   * Listings can be suspended by moderators with a reason. A suspended property cannot be listed
--     (CHECK), so every public query that filters on `listed` hides it with no further change.
--   * Disputes: a tenant reports a problem with a booking or payment; support resolves it with a
--     resolution the tenant sees.
--   * Feature flags (platform-wide switches, audited).
--   * DPDP data requests: export (self-service, recorded) and erasure (checked and carried out by
--     a platform admin). Erased users keep their id (for ledger/audit integrity) but no phone,
--     name or email.

-- Compliance verification: reject with reason ------------------------------------------------------
ALTER TABLE compliance_documents
    ADD COLUMN rejected_at       timestamptz,
    ADD COLUMN rejected_by       uuid REFERENCES users(id),
    ADD COLUMN rejection_reason  text CHECK (length(trim(rejection_reason)) BETWEEN 5 AND 300),
    ADD CONSTRAINT compliance_rejection_complete CHECK (
        (rejected_at IS NULL) = (rejected_by IS NULL) AND (rejected_at IS NULL) = (rejection_reason IS NULL)),
    ADD CONSTRAINT compliance_verified_or_rejected CHECK (verified_at IS NULL OR rejected_at IS NULL);

CREATE OR REPLACE VIEW compliance_status AS
WITH req AS (
    SELECT p.id AS property_id, cr.rules_version, cr.doc_type
    FROM properties p
    JOIN compliance_requirements cr ON (NOT cr.only_if_food OR p.food_included)
), best AS (
    SELECT DISTINCT ON (property_id, doc_type)
           property_id, doc_type, id AS document_id, expires_on, verified_at
    FROM compliance_documents
    WHERE rejected_at IS NULL
    ORDER BY property_id, doc_type,
             (verified_at IS NOT NULL) DESC, expires_on DESC NULLS FIRST
)
SELECT req.property_id, req.rules_version, req.doc_type, b.document_id, b.expires_on,
       (b.verified_at IS NOT NULL) AS verified,
       CASE WHEN b.document_id IS NULL                              THEN 'missing'
            WHEN b.expires_on IS NOT NULL AND b.expires_on < current_date THEN 'expired'
            WHEN b.verified_at IS NULL                              THEN 'unverified'
            WHEN b.expires_on IS NOT NULL AND b.expires_on < current_date + 30 THEN 'expiring'
            ELSE 'valid' END AS status
FROM req LEFT JOIN best b USING (property_id, doc_type);

-- Listing suspension --------------------------------------------------------------------------------
ALTER TABLE properties
    ADD COLUMN suspended_at       timestamptz,
    ADD COLUMN suspended_by       uuid REFERENCES users(id),
    ADD COLUMN suspension_reason  text CHECK (length(trim(suspension_reason)) BETWEEN 5 AND 300),
    ADD CONSTRAINT property_suspension_complete CHECK (
        (suspended_at IS NULL) = (suspended_by IS NULL) AND (suspended_at IS NULL) = (suspension_reason IS NULL)),
    ADD CONSTRAINT suspended_property_not_listed CHECK (suspended_at IS NULL OR NOT listed);

-- Disputes ------------------------------------------------------------------------------------------
CREATE TABLE disputes (
    id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    booking_id        uuid NOT NULL REFERENCES bookings(id),
    raised_by         uuid NOT NULL REFERENCES users(id),
    kind              text NOT NULL CHECK (kind IN ('booking_amount', 'refund', 'listing_mismatch', 'conduct',
                                                    'other')),
    description       text NOT NULL CHECK (length(trim(description)) BETWEEN 20 AND 1000),
    status            text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
    resolution        text CHECK (length(trim(resolution)) BETWEEN 5 AND 1000),
    resolved_by       uuid REFERENCES users(id),
    resolved_at       timestamptz,
    created_at        timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT dispute_resolution_complete CHECK (
        (status = 'resolved') = (resolved_at IS NOT NULL)
        AND (resolved_at IS NULL) = (resolved_by IS NULL)
        AND (resolved_at IS NULL) = (resolution IS NULL))
);
CREATE UNIQUE INDEX one_open_dispute_per_booking ON disputes (booking_id) WHERE status = 'open';
CREATE INDEX disputes_open ON disputes (created_at) WHERE status = 'open';

-- Feature flags -------------------------------------------------------------------------------------
CREATE TABLE feature_flags (
    key          text PRIMARY KEY CHECK (key ~ '^[a-z][a-z_]*\.[a-z][a-z_]*$'),
    enabled      boolean NOT NULL,
    description  text NOT NULL,
    updated_by   uuid REFERENCES users(id),
    updated_at   timestamptz NOT NULL DEFAULT now()
);
INSERT INTO feature_flags (key, enabled, description) VALUES
    ('reviews.writing',  true, 'Residents can write new reviews. Off: the form explains reviews are paused.'),
    ('payments.online',  true, 'Tenants can pay booking amounts and rent online. Off: pay the PG directly.'),
    ('bookings.requests', true, 'Tenants can send new visit and booking requests. Off: listings stay visible.');

-- DPDP data requests ---------------------------------------------------------------------------------
ALTER TABLE users
    ADD COLUMN erased_at timestamptz,
    ALTER COLUMN phone DROP NOT NULL,
    ADD CONSTRAINT users_phone_unless_erased CHECK ((erased_at IS NULL) = (phone IS NOT NULL)),
    ADD CONSTRAINT users_erased_has_no_personal_data CHECK (
        erased_at IS NULL OR (name IS NULL AND email IS NULL AND NOT active));

CREATE TABLE data_requests (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id       uuid NOT NULL REFERENCES users(id),
    kind          text NOT NULL CHECK (kind IN ('export', 'erasure')),
    status        text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'completed', 'rejected')),
    reason        text CHECK (length(reason) <= 500),          -- the requester's own words (optional)
    outcome       text CHECK (length(trim(outcome)) BETWEEN 5 AND 1000),  -- shown to the requester
    handled_by    uuid REFERENCES users(id),
    requested_at  timestamptz NOT NULL DEFAULT now(),
    due_by        timestamptz NOT NULL DEFAULT now() + interval '30 days',
    closed_at     timestamptz,
    -- 'app': the person asked from their own account. 'outside': support recorded a request that came
    -- by email or letter, with how the requester's identity was confirmed.
    channel        text NOT NULL DEFAULT 'app' CHECK (channel IN ('app', 'outside')),
    identity_check text CHECK (length(trim(identity_check)) BETWEEN 5 AND 300),
    recorded_by    uuid REFERENCES users(id),
    CONSTRAINT data_request_outside_has_identity_check CHECK (
        (channel = 'outside') = (identity_check IS NOT NULL AND recorded_by IS NOT NULL)),
    CONSTRAINT data_request_closed_has_outcome CHECK (
        (status = 'requested') = (closed_at IS NULL) AND (status = 'requested' OR outcome IS NOT NULL))
);
CREATE UNIQUE INDEX one_open_erasure_per_user ON data_requests (user_id) WHERE kind = 'erasure' AND status = 'requested';
CREATE INDEX data_requests_open ON data_requests (due_by) WHERE status = 'requested';
