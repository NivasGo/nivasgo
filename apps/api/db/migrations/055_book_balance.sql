-- Money book balances from one place (Srini's blocker, 2026-12-06; docs/adr/0032 §1). Every cash or bank figure
-- (each row's "after", Cash & bank, the cash count's "book says", Today) is computed by book_balance() over the
-- entries, never stored: a backdated entry or a new opening moves every figure the same way.
--
-- The balance of an account for some properties at a point in the book: for each property its newest opening on or
-- before that day (an opening is the balance at the start of its day), plus money in minus money out from the
-- opening's day up to the point. A point is the end of an IST day, or a place within the day in the book's order
-- (created_at, then source_id): a row's own position, or the moment a cash count was saved.

CREATE FUNCTION book_balance(p_props uuid[], p_account text, p_on date,
                             p_upto_at timestamptz DEFAULT NULL, p_upto_id text DEFAULT NULL)
RETURNS bigint LANGUAGE sql STABLE AS $$
    WITH op AS (SELECT DISTINCT ON (property_id) property_id, amount_paise, as_of
                FROM book_openings
                WHERE property_id = ANY(p_props) AND account = p_account AND as_of <= p_on
                ORDER BY property_id, as_of DESC, created_at DESC)
    SELECT (coalesce((SELECT sum(amount_paise) FROM op), 0)
            + coalesce((SELECT sum(CASE WHEN m.direction = 'in' THEN m.amount_paise ELSE -m.amount_paise END)
                        FROM money_book m LEFT JOIN op o ON o.property_id = m.property_id
                        WHERE m.property_id = ANY(p_props) AND m.account = p_account AND m.moves_balance
                          AND (o.as_of IS NULL OR m.entry_date >= o.as_of)
                          AND (m.entry_date < p_on
                               OR (m.entry_date = p_on
                                   AND (p_upto_at IS NULL
                                        OR m.created_at < p_upto_at
                                        OR (m.created_at = p_upto_at
                                            AND (p_upto_id IS NULL OR m.source_id <= p_upto_id)))))), 0))::bigint
$$;

COMMENT ON FUNCTION book_balance IS 'Cash or bank balance at the end of a day, or at a point within it (docs/adr/0032 §1)';
