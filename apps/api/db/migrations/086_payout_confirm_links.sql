-- 086_payout_confirm_links: an owner confirms NivasGo's payout account change with a link emailed to their own
-- verified email (Srini, 17 Dec 2026), while SMS codes are off (docs/adr/0036). Confirming needs BOTH the signed-in
-- session of the owner the link was sent to AND the link: a stolen cookie alone is not enough;
-- an inbox alone (which can reset the password) is refused for 24 hours after a password change.
-- The link carries 32 random bytes; only their SHA-256 is stored. 30 minutes, one use, bound to one user, one operator
-- and one change.
CREATE TABLE payment_account_change_links (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    change_id   uuid NOT NULL REFERENCES payment_account_changes(id),
    operator_id uuid NOT NULL REFERENCES operators(id),
    user_id     uuid NOT NULL REFERENCES users(id),
    token_hash  text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
    created_at  timestamptz NOT NULL DEFAULT now(),
    expires_at  timestamptz NOT NULL,
    used_at     timestamptz,
    CONSTRAINT payout_link_expiry CHECK (expires_at > created_at AND expires_at <= created_at + interval '30 minutes'),
    CONSTRAINT payout_link_used_in_time CHECK (used_at IS NULL OR used_at <= expires_at)
);
CREATE INDEX payment_account_change_links_change ON payment_account_change_links (change_id);

-- One use: a link is marked used once and never edited after that (nor its binding ever).
CREATE FUNCTION payment_account_change_link_once() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.used_at IS NOT NULL OR NEW.change_id <> OLD.change_id OR NEW.operator_id <> OLD.operator_id
       OR NEW.user_id <> OLD.user_id OR NEW.token_hash <> OLD.token_hash OR NEW.created_at <> OLD.created_at
       OR NEW.expires_at <> OLD.expires_at THEN
        RAISE EXCEPTION 'a payout confirm link is used once and never edited' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER payment_account_change_link_once BEFORE UPDATE ON payment_account_change_links
    FOR EACH ROW EXECUTE FUNCTION payment_account_change_link_once();

-- A change confirmed this way says so ('owner_email'); four eyes hold for it as for a code.
ALTER TABLE payment_account_changes DROP CONSTRAINT payment_account_changes_decided_how_check;
ALTER TABLE payment_account_changes ADD CONSTRAINT payment_account_changes_decided_how_check
    CHECK (decided_how IN ('owner_code', 'owner_email', 'second_admin', 'cancelled'));
ALTER TABLE payment_account_changes DROP CONSTRAINT account_change_second_admin;
ALTER TABLE payment_account_changes ADD CONSTRAINT account_change_second_admin
    CHECK (decided_how NOT IN ('second_admin', 'owner_code', 'owner_email') OR decided_by <> requested_by);
