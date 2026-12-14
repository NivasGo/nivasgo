-- A move-out credit is its own kind of rent adjustment, so the settlement shows it on its own line, and every new
-- adjustment names the rent period it reduces, so a move-out credit can net out the waivers of that period
-- (docs/adr/0035 item 11). Additive: existing rows keep adjustment_kind NULL; the CHECK applies to new rows.

ALTER TABLE ledger_entries ADD COLUMN adjustment_kind text
    CHECK (adjustment_kind IN ('waiver', 'move_out_credit'));

ALTER TABLE ledger_entries ADD CONSTRAINT adjustment_kind_only_on_adjustments
    CHECK (adjustment_kind IS NULL OR entry_type = 'adjustment');

ALTER TABLE ledger_entries ADD CONSTRAINT adjustment_names_kind_and_period
    CHECK (entry_type <> 'adjustment'
           OR (adjustment_kind IS NOT NULL AND period IS NOT NULL AND extract(day FROM period) = 1)) NOT VALID;

-- At most one move-out credit per stay and period (the move-out also locks the stay).
CREATE UNIQUE INDEX one_move_out_credit_per_period ON ledger_entries (stay_id, period)
    WHERE adjustment_kind = 'move_out_credit';

-- ledger_effective was created as e.*, which Postgres froze to the columns of the time: add the new one.
CREATE OR REPLACE VIEW ledger_effective AS
SELECT e.* FROM ledger_entries e
WHERE e.entry_type <> 'reversal'
  AND NOT EXISTS (SELECT 1 FROM ledger_entries r WHERE r.reverses_entry_id = e.id);
