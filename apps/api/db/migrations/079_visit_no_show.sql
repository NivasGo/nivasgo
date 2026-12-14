-- A confirmed visit never completes by itself. After the visit time the owner says whether it happened
-- (Yes -> completed, No -> expired, a no show); unanswered after 24 h the worker expires it.
INSERT INTO request_transitions VALUES ('visit', 'confirmed', 'expired') ON CONFLICT DO NOTHING;
