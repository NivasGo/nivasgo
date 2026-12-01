-- 004_messaging: WhatsApp inbox (idempotent by provider message id) and outbox.
-- The API never calls WhatsApp inline; it writes to the outbox and a worker sends.

CREATE TABLE wa_inbox (
    wa_message_id  text PRIMARY KEY,           -- provider id => duplicate webhooks ignored
    from_phone     text NOT NULL,
    body           text NOT NULL,
    received_at    timestamptz NOT NULL DEFAULT now(),
    user_id        uuid REFERENCES app_users(id),
    intent         text,
    handled        boolean NOT NULL DEFAULT false
);

CREATE TABLE wa_outbox (
    id           bigserial PRIMARY KEY,
    to_phone     text NOT NULL,
    body         text NOT NULL,
    template     text,                        -- approved template name for business-initiated msgs
    dedupe_key   text UNIQUE,                 -- e.g. 'vacancy_ping:<property>:<iso week>'
    created_at   timestamptz NOT NULL DEFAULT now(),
    sent_at      timestamptz,
    attempts     int NOT NULL DEFAULT 0,
    last_error   text
);
CREATE INDEX ON wa_outbox (created_at) WHERE sent_at IS NULL;
