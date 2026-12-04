-- 035_owner_listing_tools: owners review the transit points the database measured (overnight plan, section 3).
-- Additive only.
--   * property_transit (migration 028) is recomputed by triggers whenever the pin or a station moves, so the
--     owner's decision is kept apart from it, per property and landmark: 'confirmed' or 'hidden'. A decision
--     outlives a recompute; if the point stops being one of the two nearest, the decision simply has no row to
--     act on until it comes back.
--   * property_transit_public: what tenants may see. Hidden points never show; the rest keep their order and get
--     a public_rank (1 = the nearest point that is not hidden), so cards show the next point after a hidden one.
-- The owner can only confirm or hide; the points themselves are still measured from public_location
-- (fuzzed, ADR 0016), never typed in.

CREATE TABLE property_transit_reviews (
    property_id uuid NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
    landmark_id uuid NOT NULL REFERENCES landmarks(id) ON DELETE CASCADE,
    status      text NOT NULL CHECK (status IN ('confirmed', 'hidden')),
    decided_by  uuid REFERENCES users(id) ON DELETE SET NULL,
    decided_at  timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (property_id, landmark_id)
);

CREATE VIEW property_transit_public AS
SELECT t.property_id, t.rank, t.landmark_id, t.distance_m,
       row_number() OVER (PARTITION BY t.property_id ORDER BY t.rank)::int AS public_rank
FROM property_transit t
LEFT JOIN property_transit_reviews r ON r.property_id = t.property_id AND r.landmark_id = t.landmark_id
WHERE r.status IS DISTINCT FROM 'hidden';
