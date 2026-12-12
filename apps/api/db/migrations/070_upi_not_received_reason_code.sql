-- Not received: a ready reason is stored as a code, so each reader sees it in their own language (a tenant using
-- Telugu reads it in Telugu). A reason the owner typed stays as typed. Exactly one of the two once marked; existing
-- rows have the typed reason and no code, so they satisfy the new check.
ALTER TABLE payment_orders
    ADD COLUMN not_received_reason_code text
        CHECK (not_received_reason_code IN ('not_in_account', 'amount_less', 'note_missing'));

ALTER TABLE payment_orders DROP CONSTRAINT upi_not_received_reason;
ALTER TABLE payment_orders
    ADD CONSTRAINT upi_not_received_reason CHECK (
        CASE WHEN not_received_by IS NULL
             THEN not_received_reason IS NULL AND not_received_reason_code IS NULL
             ELSE (not_received_reason IS NULL) <> (not_received_reason_code IS NULL) END);
