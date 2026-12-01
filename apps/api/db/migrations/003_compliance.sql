-- 003_compliance: documents, CCTV health checks, and a versioned "Safe Stay" badge.
-- Requirements live in data (not code) so new police/GHMC rules = new rows, new version.

CREATE TYPE compliance_doc_type AS ENUM (
    'police_registration',   -- Form A at local police station
    'trade_licence',         -- GHMC / municipal trade licence
    'fssai',                 -- food licence/registration
    'fire_noc',
    'building_approval',
    'labour_licence'
);

CREATE TABLE compliance_requirements (
    rules_version  text NOT NULL,
    doc_type       compliance_doc_type NOT NULL,
    only_if_food   boolean NOT NULL DEFAULT false,
    note           text,
    PRIMARY KEY (rules_version, doc_type)
);

-- v1 = Telangana (Hyderabad / Cyberabad) baseline from 2026 police & GHMC directives.
-- Verify with the authorities before showing badges publicly.
INSERT INTO compliance_requirements (rules_version, doc_type, only_if_food, note) VALUES
  ('tg-v1', 'police_registration', false, 'Form A at local police station'),
  ('tg-v1', 'trade_licence',       false, 'GHMC trade licence'),
  ('tg-v1', 'fssai',               true,  'Required when meals are served'),
  ('tg-v1', 'fire_noc',            false, 'Fire safety NOC'),
  ('tg-v1', 'building_approval',   false, 'Valid building permission');

CREATE TABLE compliance_documents (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    property_id   uuid NOT NULL REFERENCES properties(id),
    doc_type      compliance_doc_type NOT NULL,
    doc_number    text NOT NULL,
    issued_on     date NOT NULL,
    expires_on    date,                       -- NULL = no expiry
    file_url      text NOT NULL,
    verified_by   uuid REFERENCES app_users(id),  -- platform staff who checked the original
    verified_at   timestamptz,
    created_at    timestamptz NOT NULL DEFAULT now(),
    CHECK (expires_on IS NULL OR expires_on > issued_on),
    CHECK ((verified_by IS NULL) = (verified_at IS NULL))
);
CREATE INDEX ON compliance_documents (property_id, doc_type);

CREATE TABLE cctv_checks (
    id               bigserial PRIMARY KEY,
    property_id      uuid NOT NULL REFERENCES properties(id),
    checked_at       timestamptz NOT NULL DEFAULT now(),
    cameras_total    int NOT NULL CHECK (cameras_total > 0),
    cameras_working  int NOT NULL CHECK (cameras_working >= 0),
    photo_url        text NOT NULL,           -- timestamped photo of the DVR screen
    CHECK (cameras_working <= cameras_total)
);
CREATE INDEX ON cctv_checks (property_id, checked_at DESC);

-- Per property, per required doc: best current document and its status.
CREATE VIEW compliance_status AS
WITH req AS (
    SELECT p.id AS property_id, cr.rules_version, cr.doc_type
    FROM properties p
    JOIN compliance_requirements cr ON (NOT cr.only_if_food OR p.food_included)
), best AS (
    SELECT DISTINCT ON (property_id, doc_type)
           property_id, doc_type, id AS document_id, expires_on, verified_at
    FROM compliance_documents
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

-- Badge: every required doc valid/expiring, AND a CCTV check in the last 7 days
-- with all cameras working. Reasons explain exactly why a badge is withheld.
CREATE VIEW safe_stay_badge AS
WITH docs AS (
    SELECT property_id, rules_version,
           array_agg(doc_type::text || ':' || status ORDER BY doc_type)
               FILTER (WHERE status NOT IN ('valid', 'expiring')) AS doc_problems
    FROM compliance_status GROUP BY property_id, rules_version
), cctv AS (
    SELECT DISTINCT ON (property_id) property_id, checked_at, cameras_total, cameras_working
    FROM cctv_checks ORDER BY property_id, checked_at DESC
)
SELECT d.property_id, d.rules_version,
       (d.doc_problems IS NULL
        AND c.checked_at > now() - interval '7 days'
        AND c.cameras_working = c.cameras_total) AS eligible,
       coalesce(d.doc_problems, '{}')
       || CASE WHEN c.checked_at IS NULL THEN ARRAY['cctv:never_checked']
               WHEN c.checked_at <= now() - interval '7 days' THEN ARRAY['cctv:check_overdue']
               WHEN c.cameras_working < c.cameras_total
                    THEN ARRAY['cctv:' || (c.cameras_total - c.cameras_working) || '_not_working']
               ELSE '{}'::text[] END AS reasons,
       c.checked_at AS last_cctv_check
FROM docs d LEFT JOIN cctv c USING (property_id);
