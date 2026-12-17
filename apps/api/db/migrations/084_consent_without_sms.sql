-- 084_consent_without_sms: a move-in never waits for the resident's consent (Srini, 17 Dec 2026).
--
-- Until SMS is approved (DLT) the 6-digit code can't reach the resident, so consent is recorded one of four ways:
--   otp          the code sent to the resident's own phone (013_owner_console), only while SMS is on;
--   paper        the owner ticked "Consent given on paper" and uploaded a photo of the signed form (private docs
--                bucket, upload purpose consent_form, read only through GET /v1/files/{id});
--   invite_link  the resident agreed to the privacy notice on their invite link (docs/adr/0036 §7);
--   legacy       recorded before code confirmation existed;
--   pending      not given yet: the stay exists, the invite link asks for it.
-- Every way but pending carries the notice version and the time; paper carries the signed form. Existing rows are
-- 'otp' or 'legacy' with both set, so they stay valid.

ALTER TYPE upload_purpose ADD VALUE IF NOT EXISTS 'consent_form';

ALTER TABLE residents
    ALTER COLUMN consent_version DROP NOT NULL,
    ALTER COLUMN consent_at DROP NOT NULL,
    ADD COLUMN consent_upload_id uuid UNIQUE REFERENCES uploads(id);

-- The CHECK added inline by 013_owner_console (Postgres named it residents_consent_method_check).
ALTER TABLE residents DROP CONSTRAINT residents_consent_method_check;
ALTER TABLE residents
    ADD CONSTRAINT residents_consent_method_check
        CHECK (consent_method IN ('otp', 'legacy', 'paper', 'invite_link', 'pending')),
    -- Given consent says which notice and when; pending has neither.
    ADD CONSTRAINT consent_given_has_version_and_time
        CHECK ((consent_method = 'pending') = (consent_at IS NULL)
               AND (consent_method = 'pending' OR consent_version IS NOT NULL)),
    -- Paper consent needs the photo of the signed form; only paper consent has one.
    ADD CONSTRAINT paper_consent_has_document
        CHECK ((consent_method = 'paper') = (consent_upload_id IS NOT NULL));

CREATE INDEX residents_consent_pending ON residents (operator_id) WHERE consent_method = 'pending';
