-- Resized copies of approved photos (thumb, card; PR #157). approve_photo publishes them next to the full photo and
-- records it here, so the API offers a size only when its file exists; older photos (no copies) fall back to full.
ALTER TABLE photos ADD COLUMN has_variants boolean NOT NULL DEFAULT false;
