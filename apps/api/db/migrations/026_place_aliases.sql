-- 026_place_aliases: other names people type for a place ("Hitech City", "HITEC", "Cyber Towers"), so a
-- typed search finds the same places as choosing the place from the suggestions (section 8). An alias
-- points at a locality or a landmark of the same city; the search then runs around it (its radius takes in
-- the nearby localities, e.g. Hitech City covers Madhapur, Kondapur and Gachibowli).

CREATE TABLE place_aliases (
    city_slug      text NOT NULL REFERENCES cities(slug),
    alias          text NOT NULL CHECK (alias = lower(alias) AND length(alias) BETWEEN 2 AND 60),
    locality_slug  text,
    landmark_slug  text,
    PRIMARY KEY (city_slug, alias),
    CHECK ((locality_slug IS NULL) <> (landmark_slug IS NULL))
);
CREATE INDEX place_aliases_trgm ON place_aliases USING gin (alias gin_trgm_ops);

INSERT INTO place_aliases (city_slug, alias, locality_slug) VALUES
  ('hyderabad', 'hitec city',        'hitech-city'),
  ('hyderabad', 'hi-tech city',      'hitech-city'),
  ('hyderabad', 'hi tech city',      'hitech-city'),
  ('hyderabad', 'hitec',             'hitech-city'),
  ('hyderabad', 'hitech',            'hitech-city'),
  ('hyderabad', 'cyber towers',      'hitech-city'),
  ('hyderabad', 'cyberabad',         'hitech-city'),
  ('hyderabad', 'financial district', 'nanakramguda'),
  ('hyderabad', 'gachibowli stadium', 'gachibowli'),
  ('hyderabad', 'sr nagar',          'sr-nagar'),
  ('hyderabad', 's r nagar',         'sr-nagar'),
  ('hyderabad', 'lb nagar',          'lb-nagar'),
  ('hyderabad', 'l b nagar',         'lb-nagar'),
  ('hyderabad', 'jubilee hills',     'jubilee-hills'),
  ('hyderabad', 'banjara hills',     'banjara-hills'),
  ('hyderabad', 'secunderabad station', 'secunderabad');

-- Aliases are reference data: tests and the demo reset keep them (like cities and localities).
