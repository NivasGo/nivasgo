-- 020_mobile: the phone app (phase 10, docs/adr/0024).

-- A push token belongs to the session that registered it. When that session ends (logout, "other sessions
-- end" after a mobile or email change, a revoked role, expiry), the phone stops getting pushes: delivery
-- reads live_push_tokens, never push_tokens directly.
ALTER TABLE push_tokens ADD COLUMN session_id uuid REFERENCES auth_sessions(id);
CREATE INDEX ON push_tokens (session_id);
-- Tokens registered before this rule have no session: retire them. The app registers again at its next start.
UPDATE push_tokens SET revoked_at = now() WHERE session_id IS NULL AND revoked_at IS NULL;
ALTER TABLE push_tokens ADD CONSTRAINT push_token_has_session CHECK (revoked_at IS NOT NULL OR session_id IS NOT NULL);

CREATE VIEW live_push_tokens AS
    SELECT t.id, t.user_id, t.token, t.platform, t.session_id
    FROM push_tokens t JOIN auth_sessions s ON s.id = t.session_id
    WHERE t.revoked_at IS NULL AND s.revoked_at IS NULL AND s.expires_at > now();

-- Idempotency-Key: an owner action the phone queued while offline may be sent twice (a lost response, a
-- retry after reconnecting). The first response is kept for 7 days and returned again for the same key;
-- the same key with a different request is refused. One row per person and key.
CREATE TABLE idempotency_keys (
    user_id         uuid NOT NULL REFERENCES users(id),
    key             uuid NOT NULL,
    operation       text NOT NULL,
    request_sha256  text NOT NULL CHECK (request_sha256 ~ '^[0-9a-f]{64}$'),
    response        jsonb NOT NULL,
    created_at      timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, key)
);
CREATE INDEX ON idempotency_keys (created_at);
