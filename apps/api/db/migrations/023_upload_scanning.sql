-- 023_upload_scanning: every completed upload is scanned for malware by the worker (ClamAV) before anyone can
-- view it (docs/adr/0026). Until the scan is clean, GET /v1/files/{id}, the pending-photo preview and photo
-- approval refuse it. An infected file is moved to quarantine/ in the private bucket and never served.
--
-- Existing completed uploads start as 'pending' too, so the worker scans them after this migration.

ALTER TABLE uploads
    ADD COLUMN scan_status    text NOT NULL DEFAULT 'pending'
                              CHECK (scan_status IN ('pending', 'clean', 'quarantined')),
    ADD COLUMN scanned_at     timestamptz,
    ADD COLUMN scan_engine    text,          -- e.g. "ClamAV 1.5.5/28196": which signatures said so
    ADD COLUMN scan_signature text,          -- the malware name when quarantined (never file content)
    ADD CONSTRAINT uploads_scanned_when_decided CHECK ((scan_status = 'pending') = (scanned_at IS NULL)),
    ADD CONSTRAINT uploads_signature_only_when_quarantined
        CHECK ((scan_status = 'quarantined') = (scan_signature IS NOT NULL));

-- The worker's queue: completed, not yet scanned.
CREATE INDEX uploads_scan_queue ON uploads (completed_at)
    WHERE scan_status = 'pending' AND status IN ('uploaded', 'processed');
