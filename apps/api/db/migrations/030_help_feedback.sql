-- 030_help_feedback: "Was this helpful?" on help articles (section 3a). No personal data: the article, the
-- answer, the language and when. At most 300 answers an hour per article (rate limiter), so it stays small.
CREATE TABLE help_feedback (
    id         bigserial PRIMARY KEY,
    slug       text NOT NULL CHECK (slug ~ '^[a-z0-9-]{2,60}$'),
    helpful    boolean NOT NULL,
    language   text NOT NULL CHECK (language IN ('en', 'te', 'hi')),
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX help_feedback_slug ON help_feedback (slug, created_at);
