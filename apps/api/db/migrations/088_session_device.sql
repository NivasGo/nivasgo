-- 088: which device a session belongs to (QA run 18 Dec: an account showed 7 signed-in devices after a few
-- logins and logouts). Logging in again on the same device ends that device's earlier session, so a session
-- count is a device count. Only a keyed hash of (user, device id) is stored, as in known_devices (ADR 0026).
-- Additive: existing sessions keep NULL and simply expire as before.
ALTER TABLE auth_sessions ADD COLUMN device_hash text;

CREATE INDEX auth_sessions_live_device_idx ON auth_sessions (user_id, client, device_hash)
    WHERE revoked_at IS NULL AND device_hash IS NOT NULL;
