-- 024_known_devices: "New device logged in" notices for owners and wardens (docs/adr/0026).
-- A device is the random id the web BFF keeps in an httpOnly cookie, or the mobile app in its secure store,
-- sent as X-Device-Id at login. Only an HMAC of (user, device id) is stored: the id itself never is, and
-- the hash means nothing for another account or without the server key.

CREATE TABLE known_devices (
    user_id      uuid NOT NULL REFERENCES users(id),
    device_hash  text NOT NULL,
    client       text NOT NULL CHECK (client IN ('web', 'admin', 'mobile')),
    first_seen   timestamptz NOT NULL DEFAULT now(),
    last_seen    timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, device_hash)
);
