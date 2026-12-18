-- 087_consent_language: the language the privacy notice was shown in, stored with each consent next to its version
-- and timestamp (Srini, 18 Dec 2026). The notice has the same content in en, te and hi, so PRIVACY_NOTICE_VERSION is
-- unchanged. Additive: consents recorded before this keep NULL ("not recorded"); every new consent sets it
-- (app/consent.py, app/routers/stays.py), and a pending consent never has one.
ALTER TABLE residents ADD COLUMN consent_language text;
ALTER TABLE residents
    ADD CONSTRAINT residents_consent_language_check
        CHECK (consent_language IS NULL
               OR (consent_language IN ('en', 'te', 'hi') AND consent_method <> 'pending'));
