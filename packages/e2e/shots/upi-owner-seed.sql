-- Demo data for the owner's Pay by UPI screens (UPI PR 5): fictional people, Ashoka Men's PG (owner +91 90000 10001).
-- Run once on a seeded local database. Payments are inserted the way the tenant's "I've paid" leaves them (pending,
-- says paid); Received / Not received are then done on screen. Nothing here is for production.
DO $$
DECLARE
    prop uuid; op uuid; upi uuid; owner_id uuid; stay_ids uuid[]; users_ids uuid[]; available_beds uuid[];
    bk_d uuid; bk_e uuid; n int := 0; s uuid;
BEGIN
    SELECT id, operator_id INTO prop, op FROM properties WHERE name = 'Ashoka Men''s PG';
    SELECT id INTO owner_id FROM users WHERE phone = '+919000010001';
    IF EXISTS (SELECT 1 FROM payment_orders WHERE tenant_upi_ref LIKE '41234567890%' AND operator_id = op) THEN
        RETURN;  -- already seeded
    END IF;
    SELECT id INTO upi FROM operator_upi_ids WHERE operator_id = op AND property_id IS NULL AND status = 'active';
    IF upi IS NULL THEN
        INSERT INTO operator_upi_ids (operator_id, upi_id, upi_name, status, checked_by, checked_at, created_by)
        VALUES (op, 'srisai.demo@nivasgo', 'Sri Sai Hostels', 'active', (SELECT id FROM users WHERE phone = '+919000019999'), now(), owner_id)
        RETURNING id INTO upi;
    END IF;
    SELECT array_agg(id ORDER BY phone) INTO users_ids FROM users
        WHERE phone IN ('+919000010003', '+919000010004', '+919000010005', '+919000010006');
    SELECT array_agg(x.id) INTO stay_ids FROM (
        SELECT s.id FROM stays s JOIN beds b ON b.id = s.bed_id JOIN rooms r ON r.id = b.room_id
        WHERE r.property_id = prop AND s.move_out_date IS NULL ORDER BY s.id LIMIT 3) x;
    -- Three rent payments the residents say they paid (UPI references end in 1, 2, 3).
    FOREACH s IN ARRAY stay_ids LOOP
        n := n + 1;
        INSERT INTO payment_orders (reference, operator_id, property_id, purpose, stay_id, payer_user_id, amount_paise,
               payment_method, upi_id_id, status, expires_at, tenant_says_paid_at, tenant_upi_ref, created_at)
        VALUES ('ng_' || encode(gen_random_bytes(12), 'hex'), op, prop, 'rent', s, users_ids[n], 600000 + n * 50000,
                'upi_direct', upi, 'pending', now() + interval '7 days', now() - (n || ' hours')::interval,
                '41234567890' || n, now() - (n || ' hours')::interval);
    END LOOP;
    -- Two available beds: one for a booking amount still on hold (D), one for a booking whose hold ended (E).
    SELECT array_agg(x.id) INTO available_beds FROM (
        SELECT b.id FROM beds b JOIN rooms r ON r.id = b.room_id
        WHERE r.property_id = prop AND b.active
          AND NOT EXISTS (SELECT 1 FROM stays s WHERE s.bed_id = b.id AND s.move_out_date IS NULL)
          AND NOT EXISTS (SELECT 1 FROM bed_holds h WHERE h.bed_id = b.id AND h.released_at IS NULL)
        ORDER BY b.id LIMIT 2) x;
    -- D: accepted, bed held for 21 more hours. E: accepted earlier, the hold ended before the payment (a late payment).
    INSERT INTO bookings (property_id, tenant_user_id, status, sharing, ac, attached_bath, rent_paise, deposit_paise,
           booking_amount_paise, move_in_date, stay_months, tenant_name, occupation, consent_shared_at, respond_by)
    VALUES (prop, users_ids[4], 'requested', 3, false, false, 700000, 1400000, 200000, current_date + 7, 6, 'Farhan A.',
            'IT employee', now(), now() + interval '1 day') RETURNING id INTO bk_d;
    INSERT INTO bookings (property_id, tenant_user_id, status, sharing, ac, attached_bath, rent_paise, deposit_paise,
           booking_amount_paise, move_in_date, stay_months, tenant_name, occupation, consent_shared_at, respond_by)
    VALUES (prop, users_ids[2], 'requested', 3, false, false, 700000, 1400000, 200000, current_date + 5, 6, 'Meena S.',
            'Student', now(), now() + interval '1 day') RETURNING id INTO bk_e;
    INSERT INTO bed_holds (bed_id, booking_id) VALUES (available_beds[1], bk_d), (available_beds[2], bk_e);
    UPDATE bookings SET status = 'accepted', bed_id = available_beds[1], accepted_at = now() - interval '3 hours',
           hold_expires_at = now() + interval '21 hours' WHERE id = bk_d;
    UPDATE bookings SET status = 'accepted', bed_id = available_beds[2], accepted_at = now() - interval '2 days',
           hold_expires_at = now() - interval '1 day' WHERE id = bk_e;
    UPDATE bed_holds SET released_at = now() - interval '1 day', release_reason = 'expired' WHERE booking_id = bk_e;
    UPDATE bookings SET status = 'expired' WHERE id = bk_e;
    INSERT INTO payment_orders (reference, operator_id, property_id, purpose, booking_id, payer_user_id, amount_paise,
           payment_method, upi_id_id, status, expires_at, tenant_says_paid_at, tenant_upi_ref, created_at)
    VALUES ('ng_' || encode(gen_random_bytes(12), 'hex'), op, prop, 'booking_amount', bk_e, users_ids[2], 200000,
            'upi_direct', upi, 'pending', now() - interval '1 day', now() - interval '2 hours',
            '412345678905', now() - interval '2 days');
    INSERT INTO payment_orders (reference, operator_id, property_id, purpose, booking_id, payer_user_id, amount_paise,
           payment_method, upi_id_id, status, expires_at, tenant_says_paid_at, tenant_upi_ref, created_at)
    VALUES ('ng_' || encode(gen_random_bytes(12), 'hex'), op, prop, 'booking_amount', bk_d, users_ids[4], 200000,
            'upi_direct', upi, 'pending', now() + interval '21 hours', now() - interval '30 minutes',
            '412345678904', now() - interval '40 minutes');
END $$;
