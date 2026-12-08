-- 063_upload_scan_failed: malware scanning reads the verdict that Amazon GuardDuty Malware Protection for S3 writes
-- as the object tag GuardDutyMalwareScanStatus (docs/adr/0026 amendment, docs/adr/0033). Besides clean and
-- quarantined, a scan can now end without a verdict: GuardDuty could not scan the file (UNSUPPORTED,
-- ACCESS_DENIED, FAILED) or no verdict arrived within SCAN_RESULT_TIMEOUT_MINUTES. Such a file is never usable;
-- scan_failure keeps the reason code (never file content) so the owner is told why and support can see it.

ALTER TABLE uploads DROP CONSTRAINT uploads_scan_status_check;

ALTER TABLE uploads
    ADD CONSTRAINT uploads_scan_status_check CHECK (scan_status IN ('pending', 'clean', 'quarantined', 'failed')),
    ADD COLUMN scan_failure text CHECK (scan_failure IN ('unsupported', 'access_denied', 'failed', 'timeout')),
    ADD CONSTRAINT uploads_failure_only_when_failed CHECK ((scan_status = 'failed') = (scan_failure IS NOT NULL));
