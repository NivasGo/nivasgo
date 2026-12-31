-- Owner transfers that the gateway keeps refusing are retried with backoff and then stopped, instead of every minute
-- forever (QA, Dec 2026: three transfers to a placeholder Route account got http_400 from Razorpay about 3 times a
-- minute for 8 days). After each failed send the worker waits 2, 4, 8 ... minutes (at most 6 hours); after
-- TRANSFER_MAX_FAILURES failures the transfer is stopped, an ops_event alarms, and NivasGo support resumes it from the
-- admin console once the cause is fixed (POST /v1/admin/finance/transfers/retry-stopped). Additive: existing transfers
-- start with no failures counted. The guard trigger (migration 074) is unchanged: these columns are not part of a
-- transfer's plan, and a stopped transfer is still due (never sent), so nothing it fixes can change.
ALTER TABLE gateway_transfers
    ADD COLUMN failures     int NOT NULL DEFAULT 0 CHECK (failures >= 0),  -- failed sends since the last resume
    ADD COLUMN next_try_at  timestamptz,                                    -- NULL: due now
    ADD COLUMN stopped_at   timestamptz,                                    -- NULL: the worker still tries it
    ADD CONSTRAINT stopped_is_due CHECK (stopped_at IS NULL OR status = 'due');
