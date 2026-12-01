-- 015_reviews: verified-stay reviews, moderation, owner replies and derived listing metrics.
--
-- Only someone who actually stayed can review: a review belongs to one stay, written by the user
-- whose phone is the resident's phone (the API checks it), after at least 30 days or a move-out,
-- and at most 12 months after moving out. Reviews are published only after moderation.

CREATE TYPE review_status AS ENUM ('pending', 'published', 'rejected', 'removed');

CREATE TABLE reviews (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    stay_id            uuid NOT NULL UNIQUE REFERENCES stays(id),      -- one review per stay
    property_id        uuid NOT NULL REFERENCES properties(id),
    author_user_id     uuid NOT NULL REFERENCES users(id),
    safety             smallint NOT NULL CHECK (safety BETWEEN 1 AND 5),
    cleanliness        smallint NOT NULL CHECK (cleanliness BETWEEN 1 AND 5),
    food               smallint CHECK (food BETWEEN 1 AND 5),           -- NULL when the PG has no food
    owner_warden       smallint NOT NULL CHECK (owner_warden BETWEEN 1 AND 5),
    value              smallint NOT NULL CHECK (value BETWEEN 1 AND 5),
    overall            numeric(3, 2) GENERATED ALWAYS AS (
                           (safety + cleanliness + coalesce(food, 0) + owner_warden + value)::numeric
                           / (CASE WHEN food IS NULL THEN 4 ELSE 5 END)) STORED,
    deposit_outcome    text CHECK (deposit_outcome IN ('full', 'partial', 'not_yet')),
    body               text NOT NULL CHECK (length(trim(body)) BETWEEN 20 AND 2000),
    -- What readers see about the author, fixed at submission: first name and occupation only.
    author_display     text NOT NULL CHECK (length(author_display) BETWEEN 2 AND 60),
    stayed_months      smallint NOT NULL CHECK (stayed_months >= 1),
    stayed_until       date,                                           -- NULL = still living there
    status             review_status NOT NULL DEFAULT 'pending',
    moderation_reason  text CHECK (length(moderation_reason) <= 300),
    moderated_by       uuid REFERENCES users(id),
    moderated_at       timestamptz,
    owner_reply        text CHECK (length(trim(owner_reply)) BETWEEN 2 AND 1000),
    owner_reply_by     uuid REFERENCES users(id),
    owner_reply_at     timestamptz,
    flagged_reason     text CHECK (length(flagged_reason) <= 300),     -- owner asked moderators to look again
    created_at         timestamptz NOT NULL DEFAULT now(),
    CHECK (status NOT IN ('rejected', 'removed') OR length(trim(coalesce(moderation_reason, ''))) >= 5)
);
CREATE INDEX ON reviews (property_id, status, created_at DESC);
CREATE INDEX ON reviews (status, created_at) WHERE status = 'pending' OR flagged_reason IS NOT NULL;

-- Review photos use the photo pipeline (EXIF stripped, WebP, moderated) and belong to one review.
ALTER TABLE photos ADD COLUMN review_id uuid REFERENCES reviews(id);
ALTER TABLE photos ADD CONSTRAINT photos_review_only_for_review_photos
    CHECK (review_id IS NULL OR purpose = 'review_photo');

-- Per-listing numbers shown on cards and the listing page. The Bayesian average pulls listings
-- with few reviews towards the platform mean (prior weight 5), so 1 glowing review does not outrank
-- 40 good ones. Deposit reliability needs at least 3 answers from people who moved out.
CREATE VIEW property_review_stats AS
WITH pub AS (
    SELECT * FROM reviews WHERE status = 'published'
), prior AS (
    SELECT coalesce(avg(overall), 4.0) AS mean FROM pub
), agg AS (
    SELECT property_id, count(*) AS n, sum(overall) AS total,
           avg(safety) AS safety, avg(cleanliness) AS cleanliness, avg(food) AS food,
           avg(owner_warden) AS owner_warden, avg(value) AS value,
           count(*) FILTER (WHERE deposit_outcome IS NOT NULL AND stayed_until IS NOT NULL) AS deposit_answers,
           count(*) FILTER (WHERE deposit_outcome = 'full' AND stayed_until IS NOT NULL) AS deposit_full
    FROM pub GROUP BY property_id
)
SELECT a.property_id, a.n AS review_count,
       round(((5 * p.mean + a.total) / (5 + a.n))::numeric, 2) AS bayesian_rating,
       round(a.total / a.n, 1) AS average_rating,
       round(a.safety, 1) AS safety, round(a.cleanliness, 1) AS cleanliness, round(a.food, 1) AS food,
       round(a.owner_warden, 1) AS owner_warden, round(a.value, 1) AS value,
       CASE WHEN a.deposit_answers >= 3 THEN round(100.0 * a.deposit_full / a.deposit_answers)::int END
           AS deposit_refund_percent
FROM agg a CROSS JOIN prior p;

-- Median time from a visit or booking request to the owner's first reply, last 90 days (minutes).
-- Shown only with at least 3 replies ("Usually replies within 2 hours").
CREATE VIEW property_reply_times AS
WITH firsts AS (
    SELECT coalesce(v.property_id, b.property_id) AS property_id,
           min(e.at) - min(coalesce(v.created_at, b.created_at)) AS waited
    FROM request_events e
    LEFT JOIN visits v ON v.id = e.visit_id
    LEFT JOIN bookings b ON b.id = e.booking_id
    WHERE e.status IN ('confirmed', 'new_time_proposed', 'declined', 'accepted')
      AND e.actor_user_id IS NOT NULL
      AND coalesce(v.created_at, b.created_at) > now() - interval '90 days'
    GROUP BY coalesce(v.property_id, b.property_id), e.visit_id, e.booking_id
)
SELECT property_id, count(*) AS replies,
       (extract(epoch FROM percentile_cont(0.5) WITHIN GROUP (ORDER BY waited)) / 60)::int AS median_reply_minutes
FROM firsts GROUP BY property_id HAVING count(*) >= 3;
