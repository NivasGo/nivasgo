-- Changing an operator's online payment (settlement) account (Srini, #209). An admin's change of the account waits
-- until an owner of the operator confirms it with a code to their mobile, or a second admin (not the one who asked)
-- approves it. The owners are told at once; the current account stays active until then. A change is decided once
-- and never deleted. Status-only changes of the same account (suspend, activate) apply at once and are not kept here.
CREATE TABLE payment_account_changes (
    id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    operator_id          uuid NOT NULL REFERENCES operators(id),
    provider             text NOT NULL CHECK (provider IN ('razorpay', 'cashfree')),
    provider_account_id  text NOT NULL CHECK (provider_account_id ~ '^[A-Za-z0-9_\-]{3,64}$'),
    bank_last4           text CHECK (bank_last4 ~ '^[0-9]{4}$'),
    status               text NOT NULL CHECK (status IN ('pending', 'active', 'suspended')),
    requested_by         uuid NOT NULL REFERENCES users(id),
    requested_at         timestamptz NOT NULL DEFAULT now(),
    state                text NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting', 'applied', 'cancelled')),
    decided_how          text CHECK (decided_how IN ('owner_code', 'second_admin', 'cancelled')),
    decided_by           uuid REFERENCES users(id),
    decided_at           timestamptz,
    CONSTRAINT account_change_decided CHECK (
        (state = 'waiting') = (decided_how IS NULL) AND (decided_how IS NULL) = (decided_by IS NULL)
        AND (decided_how IS NULL) = (decided_at IS NULL)
        AND (state = 'cancelled') = (decided_how IS NOT DISTINCT FROM 'cancelled')),
    -- Four eyes: the admin who asked never applies their own change, as an admin or as an owner they granted.
    CONSTRAINT account_change_second_admin CHECK (decided_how NOT IN ('second_admin', 'owner_code')
                                                  OR decided_by <> requested_by)
);
CREATE UNIQUE INDEX one_waiting_account_change ON payment_account_changes (operator_id, provider)
    WHERE state = 'waiting';

CREATE FUNCTION payment_account_change_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'an account change is never deleted' USING ERRCODE = 'check_violation';
    END IF;
    IF OLD.state <> 'waiting' OR NEW.operator_id <> OLD.operator_id OR NEW.provider <> OLD.provider
       OR NEW.provider_account_id <> OLD.provider_account_id
       OR NEW.bank_last4 IS DISTINCT FROM OLD.bank_last4 OR NEW.status <> OLD.status
       OR NEW.requested_by <> OLD.requested_by OR NEW.requested_at <> OLD.requested_at THEN
        RAISE EXCEPTION 'an account change is decided once and never edited' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER payment_account_change_guard BEFORE UPDATE OR DELETE ON payment_account_changes
    FOR EACH ROW EXECUTE FUNCTION payment_account_change_guard();

-- How the session last confirmed it's you: an owner confirms an account change only with a code to their mobile.
ALTER TABLE auth_sessions ADD COLUMN reauth_method text CHECK (reauth_method IN ('password', 'phone_code'));

-- Each online order keeps the linked account it was made for, so a later account change never sends that order's
-- transfer, release or refund reversal to the new account. Existing orders take their account's current id.
ALTER TABLE payment_orders ADD COLUMN settle_account_id text;
UPDATE payment_orders o SET settle_account_id = a.provider_account_id
FROM payment_accounts a WHERE a.id = o.payment_account_id AND o.settle_account_id IS NULL;

CREATE FUNCTION payment_order_settle_account_fixed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.settle_account_id IS NOT NULL AND NEW.settle_account_id IS DISTINCT FROM OLD.settle_account_id THEN
        RAISE EXCEPTION 'an order keeps the account it was made for' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER payment_order_settle_account_fixed BEFORE UPDATE OF settle_account_id ON payment_orders
    FOR EACH ROW EXECUTE FUNCTION payment_order_settle_account_fixed();
