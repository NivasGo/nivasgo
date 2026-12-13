-- Clearing an overdue UPI refund the owner never recorded also records it (Srini, #209): the refund row says it was
-- recorded by NivasGo support (reason_code 'support_recorded'); the tenant is told in their language.
ALTER TABLE refunds DROP CONSTRAINT refunds_reason_code_check;
ALTER TABLE refunds ADD CONSTRAINT refunds_reason_code_check
    CHECK (reason_code IN ('booking_cancelled', 'no_bed_held', 'support_recorded'));
