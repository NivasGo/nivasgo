-- 010_uploads: presigned uploads for every file (docs/adr/0014). Two buckets: private (raw uploads,
-- documents, IDs, CCTV, unapproved photos) and public media (approved WebP photos only, via CDN).
-- Object keys are random ids: no names, phones or other personal data.

CREATE TYPE upload_purpose AS ENUM ('listing_photo', 'compliance_doc', 'id_document', 'cctv_photo', 'review_photo');

CREATE TABLE uploads (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    purpose         upload_purpose NOT NULL,
    status          text NOT NULL DEFAULT 'pending_upload'
                    CHECK (status IN ('pending_upload', 'uploaded', 'processed', 'rejected', 'deleted', 'expired')),
    uploaded_by     uuid NOT NULL REFERENCES users(id),
    operator_id     uuid REFERENCES operators(id),
    property_id     uuid REFERENCES properties(id),
    resident_id     uuid REFERENCES residents(id),
    -- ID documents: which document. Full Aadhaar images are never accepted; only UIDAI's masked
    -- Aadhaar (last 4 digits visible) or non-Aadhaar IDs.
    doc_kind        text CHECK (doc_kind IN ('passport', 'voter_id', 'driving_licence', 'pan', 'aadhaar_masked')),
    content_type    text NOT NULL,
    size_bytes      bigint NOT NULL CHECK (size_bytes > 0),
    object_key      text NOT NULL UNIQUE,          -- private bucket
    created_at      timestamptz NOT NULL DEFAULT now(),
    completed_at    timestamptz,
    deleted_at      timestamptz,
    delete_reason   text,
    CHECK ((purpose = 'id_document') = (doc_kind IS NOT NULL)),
    CHECK (purpose <> 'id_document' OR resident_id IS NOT NULL),
    CHECK (purpose NOT IN ('listing_photo', 'compliance_doc', 'cctv_photo', 'review_photo') OR property_id IS NOT NULL),
    CHECK ((status = 'deleted') = (deleted_at IS NOT NULL))
);
CREATE INDEX ON uploads (resident_id) WHERE purpose = 'id_document' AND status <> 'deleted';
CREATE INDEX ON uploads (status, created_at);

-- property_photos becomes photos: listing photos and review photos share one pipeline.
ALTER TABLE property_photos RENAME TO photos;
ALTER TABLE photos
    ADD COLUMN purpose      upload_purpose NOT NULL DEFAULT 'listing_photo'
                            CHECK (purpose IN ('listing_photo', 'review_photo')),
    ADD COLUMN upload_id    uuid REFERENCES uploads(id),
    ADD COLUMN media_key    text UNIQUE,              -- public media bucket; set only when approved
    ADD COLUMN reviewed_by  uuid REFERENCES users(id),
    ADD COLUMN reviewed_at  timestamptz,
    ADD CONSTRAINT photos_public_only_when_approved CHECK (media_key IS NULL OR status = 'approved');
ALTER TABLE photos ALTER COLUMN storage_key DROP NOT NULL;   -- private WebP; removed when rejected
ALTER TRIGGER property_photos_no_demo_in_production ON photos RENAME TO photos_no_demo_in_production;

-- Compliance documents and CCTV checks reference uploads instead of free-form URLs. Existing rows
-- keep their legacy URL; new rows must carry an upload (NOT VALID = checked for new rows only).
ALTER TABLE compliance_documents
    ADD COLUMN upload_id uuid REFERENCES uploads(id),
    ALTER COLUMN file_url DROP NOT NULL,
    ADD CONSTRAINT compliance_document_has_upload CHECK (upload_id IS NOT NULL) NOT VALID;
ALTER TABLE cctv_checks
    ADD COLUMN upload_id uuid REFERENCES uploads(id),
    ALTER COLUMN photo_url DROP NOT NULL,
    ADD CONSTRAINT cctv_check_has_upload CHECK (upload_id IS NOT NULL) NOT VALID;

-- Resident register retention: personal fields are anonymised after the retention period; stays
-- and the ledger stay intact (they reference the resident id, not personal data).
ALTER TABLE residents ADD COLUMN anonymized_at timestamptz;
