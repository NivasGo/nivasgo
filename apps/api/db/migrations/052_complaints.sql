-- Complaints and maintenance (docs/adr/0032 §4): a resident with a current stay raises one (web or app), or the
-- owner/warden raises it for them. Category, description, optional photo (private upload `complaint_photo`,
-- through app/photos.py, read only through GET /v1/files/{id}). Reference CP- (ADR 0027).
--
-- Status: open -> assigned -> in_progress -> resolved -> closed; the resident may reopen a resolved or closed
-- complaint within 7 days of it being resolved (reopened, then assigned/in_progress/resolved again).
-- Every change is a row in complaint_events (append-only): who, when, the new status, an optional note.
-- Staff see only complaints assigned to them, with the room and bed: never the resident's name or phone.

ALTER TYPE upload_purpose ADD VALUE IF NOT EXISTS 'complaint_photo';

CREATE TABLE complaints (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    ref             text NOT NULL DEFAULT new_ref('CP', 'complaints') UNIQUE
                    CHECK (ref ~ '^CP-[2-9A-HJ-NP-Z]{6}$'),
    property_id     uuid NOT NULL REFERENCES properties(id),
    stay_id         uuid NOT NULL REFERENCES stays(id),
    category        text NOT NULL CHECK (category IN ('water', 'electricity', 'plumbing', 'furniture', 'cleaning',
                                                       'food', 'internet', 'safety', 'other')),
    description     text NOT NULL CHECK (length(btrim(description)) BETWEEN 5 AND 1000),
    photo_upload_id uuid UNIQUE REFERENCES uploads(id),
    status          text NOT NULL DEFAULT 'open'
                    CHECK (status IN ('open', 'assigned', 'in_progress', 'resolved', 'closed', 'reopened')),
    assignee_id     uuid REFERENCES users(id),
    raised_by       uuid NOT NULL REFERENCES users(id),
    raised_via      text NOT NULL CHECK (raised_via IN ('resident', 'owner')),
    resolved_at     timestamptz,
    closed_at       timestamptz,
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT complaint_resolved_has_time CHECK (status NOT IN ('resolved', 'closed') OR resolved_at IS NOT NULL),
    CONSTRAINT complaint_closed_has_time CHECK ((status = 'closed') = (closed_at IS NOT NULL)),
    CONSTRAINT complaint_assigned_has_assignee CHECK (status NOT IN ('assigned', 'in_progress') OR assignee_id IS NOT NULL)
);
CREATE TRIGGER complaints_keep_ref BEFORE UPDATE OF ref ON complaints FOR EACH ROW EXECUTE FUNCTION keep_ref();
CREATE INDEX complaints_open ON complaints (property_id, created_at) WHERE status NOT IN ('resolved', 'closed');
CREATE INDEX complaints_stay ON complaints (stay_id, created_at DESC);
CREATE INDEX complaints_assignee ON complaints (assignee_id) WHERE status NOT IN ('resolved', 'closed');

CREATE TABLE complaint_events (
    id            bigserial PRIMARY KEY,
    complaint_id  uuid NOT NULL REFERENCES complaints(id),
    status        text NOT NULL CHECK (status IN ('open', 'assigned', 'in_progress', 'resolved', 'closed', 'reopened')),
    note          text CHECK (length(btrim(note)) BETWEEN 1 AND 500),
    by_user       uuid REFERENCES users(id),
    by_role       text NOT NULL CHECK (by_role IN ('resident', 'owner', 'warden', 'staff', 'system')),
    at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX complaint_events_by_complaint ON complaint_events (complaint_id, at);

-- The timeline is a record: rows are added, never changed or removed.
CREATE FUNCTION complaint_events_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'complaint_events is append-only' USING ERRCODE = 'restrict_violation';
END $$;
CREATE TRIGGER complaint_events_append_only BEFORE UPDATE OR DELETE ON complaint_events
    FOR EACH ROW EXECUTE FUNCTION complaint_events_append_only();

-- A complaint stays at its property and stay, and keeps who raised it.
CREATE FUNCTION complaint_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.property_id <> OLD.property_id OR NEW.stay_id <> OLD.stay_id OR NEW.raised_by <> OLD.raised_by
       OR NEW.category <> OLD.category OR NEW.description <> OLD.description
       OR NEW.photo_upload_id IS DISTINCT FROM OLD.photo_upload_id THEN
        RAISE EXCEPTION 'a complaint keeps what was raised' USING ERRCODE = 'check_violation';
    END IF;
    NEW.updated_at := now();
    RETURN NEW;
END $$;
CREATE TRIGGER complaints_guard BEFORE UPDATE ON complaints FOR EACH ROW EXECUTE FUNCTION complaint_guard();

COMMENT ON TABLE complaints IS 'Complaints and maintenance (docs/adr/0032 §4); CP- reference';
COMMENT ON TABLE complaint_events IS 'Timeline of a complaint, append-only; residents see roles, not names';

-- What fixing it cost goes to the money book (migration 048) as a Repairs expense that points back here.
ALTER TABLE book_entries ADD COLUMN complaint_id uuid REFERENCES complaints(id);
CREATE INDEX book_entries_complaint ON book_entries (complaint_id) WHERE complaint_id IS NOT NULL;
COMMENT ON COLUMN book_entries.complaint_id IS 'A repair cost recorded from a complaint (docs/adr/0032 §4)';
CREATE FUNCTION book_entry_complaint_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.complaint_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM complaints WHERE id = NEW.complaint_id AND property_id = NEW.property_id) THEN
        RAISE EXCEPTION 'a repair cost belongs to the complaint''s property' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER book_entries_complaint BEFORE INSERT ON book_entries FOR EACH ROW
    EXECUTE FUNCTION book_entry_complaint_check();
