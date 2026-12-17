-- 082_resident_accounts: which tenant accounts a resident record belongs to (docs/adr/0036 §8). The one place
-- the rule lives: every "my stay / my complaints / my payments" query and every "tell the resident" lookup reads
-- this view, never residents.phone = users.phone directly.
--
-- A resident belongs to the account that accepted its invite (residents.user_id), or, for accounts from before
-- invites, to the account whose mobile was proven by a code (phone_verified_at) and equals the resident's phone.
-- A typed, unverified mobile never links anything.
CREATE INDEX residents_phone ON residents (phone);

CREATE VIEW resident_accounts AS
    SELECT r.id AS resident_id, r.user_id, 'invite'::text AS via
    FROM residents r
    WHERE r.user_id IS NOT NULL
    UNION
    SELECT r.id, u.id, 'verified_phone'::text
    FROM residents r JOIN users u ON u.phone = r.phone AND u.phone_verified_at IS NOT NULL;

COMMENT ON VIEW resident_accounts IS
    'ADR 0036 §8: the accounts a resident record belongs to (invite link, or a verified matching mobile).';
