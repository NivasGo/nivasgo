-- 009_notifications: one outbox for every channel, a template registry, preferences, quiet hours,
-- email suppression and push tokens (docs/adr/0015). Replaces wa_outbox.

CREATE TYPE notification_channel AS ENUM ('whatsapp', 'sms_dlt', 'email_ses', 'push_expo');

-- Every message must come from an active registered template. SMS is DLT-template only.
CREATE TABLE notification_templates (
    id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    event_key             text NOT NULL,               -- 'auth.otp', 'booking.accepted' ...
    channel               notification_channel NOT NULL,
    language              text NOT NULL CHECK (language IN ('en', 'te')),
    -- DLT template id (SMS) / WhatsApp template name / SES template name. NULL only where allowed below.
    provider_template_id  text,
    -- 'template' = provider-approved template. 'session' = WhatsApp reply inside the 24h service
    -- window (Meta allows free-form replies there); only WhatsApp may use it.
    kind                  text NOT NULL DEFAULT 'template' CHECK (kind IN ('template', 'session')),
    subject               text,                        -- email only
    body                  text NOT NULL,               -- reference copy of the approved text; {var} placeholders
    variables             text[] NOT NULL DEFAULT '{}',  -- ordered (DLT and WhatsApp use positional variables)
    priority              text NOT NULL DEFAULT 'normal' CHECK (priority IN ('urgent', 'normal')),
    category              text NOT NULL,               -- preference category: security, bookings, payments, ...
    sensitive             boolean NOT NULL DEFAULT false,  -- variables scrubbed after delivery (OTP codes)
    active                boolean NOT NULL DEFAULT true,
    created_at            timestamptz NOT NULL DEFAULT now(),
    updated_at            timestamptz NOT NULL DEFAULT now(),
    CHECK (channel <> 'sms_dlt' OR (kind = 'template' AND provider_template_id IS NOT NULL)),
    CHECK (kind <> 'session' OR channel = 'whatsapp'),
    CHECK (channel <> 'whatsapp' OR kind = 'session' OR provider_template_id IS NOT NULL),
    CHECK (channel <> 'email_ses' OR subject IS NOT NULL)
);
CREATE UNIQUE INDEX one_active_template ON notification_templates (event_key, channel, language) WHERE active;

CREATE TABLE notifications_outbox (
    id                   bigserial PRIMARY KEY,
    event_key            text NOT NULL,
    channel              notification_channel NOT NULL,
    language             text NOT NULL,
    template_id          uuid NOT NULL REFERENCES notification_templates(id),
    recipient_user_id    uuid REFERENCES users(id),
    to_address           text NOT NULL,                -- phone (E.164), email, or Expo push token
    variables            jsonb NOT NULL DEFAULT '{}'::jsonb,
    priority             text NOT NULL CHECK (priority IN ('urgent', 'normal')),
    status               text NOT NULL DEFAULT 'pending'
                         CHECK (status IN ('pending', 'sent', 'failed', 'suppressed', 'cancelled')),
    not_before           timestamptz NOT NULL DEFAULT now(),   -- quiet hours and retry backoff
    attempts             int NOT NULL DEFAULT 0,
    max_attempts         int NOT NULL DEFAULT 5,
    last_error           text,
    provider_message_id  text,
    fallback_channels    notification_channel[] NOT NULL DEFAULT '{}',  -- tried in order if this one fails
    fallback_of          bigint REFERENCES notifications_outbox(id),
    dedupe_key           text UNIQUE,
    created_at           timestamptz NOT NULL DEFAULT now(),
    sent_at              timestamptz
);
CREATE INDEX outbox_due ON notifications_outbox (priority, not_before) WHERE status = 'pending';

-- Carry over undelivered WhatsApp bot replies (no production data exists; local dev may have some).
-- They become 'whatsapp.bot_reply' session messages, whose templates are registered at startup.
INSERT INTO notification_templates (event_key, channel, language, kind, body, variables, category)
VALUES ('whatsapp.bot_reply', 'whatsapp', 'en', 'session', '{text}', '{text}', 'owner_ops');
INSERT INTO notifications_outbox (event_key, channel, language, template_id, to_address, variables, priority,
                                  status, attempts, last_error, dedupe_key, created_at, sent_at)
SELECT 'whatsapp.bot_reply', 'whatsapp', 'en', t.id, o.to_phone, jsonb_build_object('text', o.body), 'normal',
       CASE WHEN o.sent_at IS NOT NULL THEN 'sent' WHEN o.attempts >= 5 THEN 'failed' ELSE 'pending' END,
       o.attempts, o.last_error, o.dedupe_key, o.created_at, o.sent_at
FROM wa_outbox o CROSS JOIN notification_templates t
WHERE t.event_key = 'whatsapp.bot_reply';
DROP TABLE wa_outbox;

-- Per-user opt-outs by category and channel. Category 'security' (OTP) cannot be turned off.
CREATE TABLE notification_preferences (
    user_id   uuid NOT NULL REFERENCES users(id),
    category  text NOT NULL CHECK (category <> 'security'),
    channel   notification_channel NOT NULL,
    enabled   boolean NOT NULL,
    PRIMARY KEY (user_id, category, channel)
);

-- Quiet hours (IST) for non-urgent messages. Default 9 PM - 8 AM.
ALTER TABLE users
    ADD COLUMN quiet_hours_enabled boolean NOT NULL DEFAULT true,
    ADD COLUMN quiet_hours_start   time NOT NULL DEFAULT '21:00',
    ADD COLUMN quiet_hours_end     time NOT NULL DEFAULT '08:00';

-- SES bounces/complaints. Addresses stored as SHA-256 of the lowercased email, not in clear.
CREATE TABLE email_suppressions (
    address_hash  text PRIMARY KEY,
    reason        text NOT NULL CHECK (reason IN ('bounce', 'complaint', 'manual')),
    detail        text,
    created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE push_tokens (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id     uuid NOT NULL REFERENCES users(id),
    token       text NOT NULL UNIQUE,                  -- ExponentPushToken[...]
    platform    text NOT NULL CHECK (platform IN ('ios', 'android')),
    created_at  timestamptz NOT NULL DEFAULT now(),
    revoked_at  timestamptz
);
