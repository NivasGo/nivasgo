-- Undo an Accept (Srini, owner walk fixes 2026-12-07, item 1): after accepting a request to book, the owner can
-- Undo for a short time. The request goes back to Requested and the held bed is released, but only
--   * within 60 seconds of the accept (the app shows Undo for 10 seconds),
--   * while no payment of the booking amount was started or made,
--   * with the hold released in the same transaction.
-- The database enforces all three (ADR 0001); app/requests.py undo_accept says why in plain words first.

INSERT INTO request_transitions VALUES ('booking', 'accepted', 'requested');

-- A booking accepted again after an Undo gets a new hold: one ACTIVE hold per booking, released ones kept.
ALTER TABLE bed_holds DROP CONSTRAINT bed_holds_booking_id_key;
CREATE UNIQUE INDEX one_active_hold_per_booking ON bed_holds (booking_id) WHERE released_at IS NULL;
CREATE INDEX ON bed_holds (booking_id);

ALTER TABLE bed_holds DROP CONSTRAINT bed_holds_release_reason_check;
ALTER TABLE bed_holds ADD CONSTRAINT bed_holds_release_reason_check
    CHECK (release_reason IN ('expired', 'declined', 'cancelled', 'moved_in', 'undone'));

CREATE FUNCTION booking_undo_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.status = 'accepted' AND NEW.status = 'requested' THEN
        IF OLD.accepted_at IS NULL OR OLD.accepted_at < now() - interval '60 seconds' THEN
            RAISE EXCEPTION 'an accept can be undone only within 60 seconds'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'booking_undo_window';
        END IF;
        IF EXISTS (SELECT 1 FROM payment_orders o WHERE o.booking_id = OLD.id
                   AND o.status IN ('created', 'pending', 'paid', 'refunded')) THEN
            RAISE EXCEPTION 'a booking with a payment cannot be undone'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'booking_undo_unpaid';
        END IF;
        IF EXISTS (SELECT 1 FROM bed_holds h WHERE h.booking_id = OLD.id AND h.released_at IS NULL) THEN
            RAISE EXCEPTION 'release the hold before undoing the accept'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'booking_undo_hold_released';
        END IF;
        IF NEW.bed_id IS NOT NULL OR NEW.accepted_at IS NOT NULL OR NEW.hold_expires_at IS NOT NULL THEN
            RAISE EXCEPTION 'an undone accept clears its bed, accept time and hold'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'booking_undo_clears';
        END IF;
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER bookings_undo_guard BEFORE UPDATE OF status ON bookings
    FOR EACH ROW EXECUTE FUNCTION booking_undo_guard();
