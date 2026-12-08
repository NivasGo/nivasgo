-- Owner photo editor, server side (docs/design/proposals/2026-12-09-photo-editor/PLAN.md).
-- A listing photo is one platform shape, 4:3. The owner's edits are PARAMETERS (never browser pixels): the server
-- renders them from a private master (masters/<id>.webp in the docs bucket, deleted with the photo and on erasure).
--
-- The edit columns always hold the LATEST saved edits (what the editor shows). Re-editing an approved photo renders
-- a new version into `pending_key` and the photo stays 'approved' with its old public copy until a moderator
-- approves the new one (then pending_key becomes storage_key) or rejects it (pending_key is deleted, the reason is
-- kept in edit_rejection_reason). One row, one master, the old public URL never changes before approval.
ALTER TABLE photos
    ADD COLUMN crop_x numeric(7, 6),
    ADD COLUMN crop_y numeric(7, 6),
    ADD COLUMN crop_w numeric(7, 6),
    ADD COLUMN crop_h numeric(7, 6),
    ADD COLUMN rotation smallint NOT NULL DEFAULT 0,
    ADD COLUMN straighten numeric(4, 2) NOT NULL DEFAULT 0,
    ADD COLUMN brightness smallint NOT NULL DEFAULT 0,
    ADD COLUMN contrast smallint NOT NULL DEFAULT 0,
    ADD COLUMN auto_fix boolean NOT NULL DEFAULT false,
    ADD COLUMN edit_version integer NOT NULL DEFAULT 0,
    ADD COLUMN edited_at timestamptz,
    -- Photos from before the editor count as checked; the upload pipeline and the backfill set false for automatic crops.
    ADD COLUMN crop_checked boolean NOT NULL DEFAULT true,
    ADD COLUMN master_key text,
    ADD COLUMN master_width integer,
    ADD COLUMN master_height integer,
    ADD COLUMN quality_codes text[] NOT NULL DEFAULT '{}',
    ADD COLUMN pending_key text,
    ADD COLUMN edit_rejection_reason text,
    ADD CONSTRAINT photos_crop_all_or_none CHECK (
        (crop_x IS NULL AND crop_y IS NULL AND crop_w IS NULL AND crop_h IS NULL)
        OR (crop_x IS NOT NULL AND crop_y IS NOT NULL AND crop_w IS NOT NULL AND crop_h IS NOT NULL)),
    ADD CONSTRAINT photos_crop_inside CHECK (
        crop_x IS NULL OR (crop_x >= 0 AND crop_y >= 0 AND crop_w > 0 AND crop_h > 0
                           AND crop_x + crop_w <= 1.000001 AND crop_y + crop_h <= 1.000001)),
    ADD CONSTRAINT photos_rotation_valid CHECK (rotation IN (0, 90, 180, 270)),
    ADD CONSTRAINT photos_straighten_range CHECK (straighten BETWEEN -10 AND 10),
    ADD CONSTRAINT photos_brightness_range CHECK (brightness BETWEEN -50 AND 50),
    ADD CONSTRAINT photos_contrast_range CHECK (contrast BETWEEN -50 AND 50),
    ADD CONSTRAINT photos_edit_version_valid CHECK (edit_version >= 0),
    ADD CONSTRAINT photos_quality_codes_valid CHECK (quality_codes <@ ARRAY['small', 'dark', 'blurry']),
    -- A pending render only exists beside an approved photo that has a master to re-render from.
    ADD CONSTRAINT photos_pending_edit_valid CHECK (pending_key IS NULL OR (status = 'approved' AND master_key IS NOT NULL));

-- The moderation queue's "edited, waiting" lookup.
CREATE INDEX photos_pending_edit_idx ON photos (created_at, id) WHERE pending_key IS NOT NULL;

-- Listing photos belong to the property: erasing the warden/staff member who uploaded one clears this link
-- (app/photo_edits.py erase_masters) and the photo stays.
ALTER TABLE photos ALTER COLUMN uploaded_by DROP NOT NULL;
