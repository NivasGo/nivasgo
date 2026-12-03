-- 029_home_shortcuts: data for the product-style home page (section 2). Additive reference data.
--   * place_shortcuts: "Near your college or office" cards per city. Each points at an existing locality or
--     landmark (where the search goes); nearby areas are computed from that point by the API.
--   * localities.blurb / blurb_te: one line for "Popular areas in <city>".

CREATE TABLE place_shortcuts (
    city_slug     text NOT NULL REFERENCES cities(slug),
    rank          smallint NOT NULL CHECK (rank BETWEEN 1 AND 12),
    icon          text NOT NULL CHECK (icon IN ('office', 'college')),
    name          text NOT NULL CHECK (length(name) BETWEEN 2 AND 40),
    name_te       text NOT NULL CHECK (length(name_te) BETWEEN 2 AND 60),
    locality_slug text,
    landmark_slug text,
    PRIMARY KEY (city_slug, rank),
    CHECK ((locality_slug IS NULL) <> (landmark_slug IS NULL))
);

-- The target must exist in the same city (no composite FK on localities/landmarks slugs: checked here).
CREATE FUNCTION place_shortcuts_target() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.locality_slug IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM localities WHERE city_slug = NEW.city_slug AND slug = NEW.locality_slug) THEN
        RAISE EXCEPTION 'place_shortcuts: no locality % in %', NEW.locality_slug, NEW.city_slug;
    END IF;
    IF NEW.landmark_slug IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM landmarks WHERE city_slug = NEW.city_slug AND slug = NEW.landmark_slug) THEN
        RAISE EXCEPTION 'place_shortcuts: no landmark % in %', NEW.landmark_slug, NEW.city_slug;
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER place_shortcuts_target BEFORE INSERT OR UPDATE ON place_shortcuts
    FOR EACH ROW EXECUTE FUNCTION place_shortcuts_target();

INSERT INTO place_shortcuts (city_slug, rank, icon, name, name_te, locality_slug, landmark_slug) VALUES
  ('hyderabad', 1, 'office',  'Hitech City',             'హైటెక్ సిటీ',              'hitech-city', NULL),
  ('hyderabad', 2, 'office',  'Financial District',      'ఫైనాన్షియల్ డిస్ట్రిక్ట్',    NULL, 'financial-district'),
  ('hyderabad', 3, 'college', 'JNTU Hyderabad',          'జేఎన్‌టీయూ హైదరాబాద్',      NULL, 'jntu-kukatpally'),
  ('hyderabad', 4, 'college', 'Osmania University',      'ఉస్మానియా విశ్వవిద్యాలయం',  NULL, 'osmania-university'),
  ('hyderabad', 5, 'college', 'Ameerpet',                'అమీర్‌పేట్',                'ameerpet', NULL),
  ('hyderabad', 6, 'college', 'University of Hyderabad', 'హైదరాబాద్ విశ్వవిద్యాలయం', NULL, 'university-of-hyderabad'),
  ('vijayawada', 1, 'college', 'Siddhartha Engineering College', 'సిద్ధార్థ ఇంజనీరింగ్ కళాశాల', NULL, 'siddhartha-engineering-college'),
  ('vijayawada', 2, 'office',  'Benz Circle',            'బెంజ్ సర్కిల్',             'benz-circle', NULL),
  ('visakhapatnam', 1, 'college', 'Andhra University',   'ఆంధ్రా విశ్వవిద్యాలయం',     NULL, 'andhra-university'),
  ('visakhapatnam', 2, 'college', 'GITAM University',    'గీతం విశ్వవిద్యాలయం',       NULL, 'gitam-university'),
  ('visakhapatnam', 3, 'office',  'Rushikonda IT Park',  'రుషికొండ ఐటీ పార్క్',        NULL, 'rushikonda-it-park');

-- "JNTU" is how people say it.
INSERT INTO place_aliases (city_slug, alias, landmark_slug) VALUES
  ('hyderabad', 'jntu', 'jntu-kukatpally'),
  ('hyderabad', 'jntu hyderabad', 'jntu-kukatpally')
ON CONFLICT DO NOTHING;

ALTER TABLE localities
    ADD COLUMN blurb    text CHECK (length(blurb) BETWEEN 10 AND 90),
    ADD COLUMN blurb_te text CHECK (length(blurb_te) BETWEEN 10 AND 120);

UPDATE localities AS l SET blurb = v.blurb, blurb_te = v.blurb_te
FROM (VALUES
  ('hyderabad', 'gachibowli',   'Next to the Financial District and the IT parks',  'ఫైనాన్షియల్ డిస్ట్రిక్ట్, ఐటీ పార్కులకు దగ్గర'),
  ('hyderabad', 'madhapur',     'Walk to Hitech City offices and the metro',        'హైటెక్ సిటీ ఆఫీసులకు, మెట్రోకు నడిచే దూరం'),
  ('hyderabad', 'kondapur',     'Quieter lanes between Hitech City and Gachibowli', 'హైటెక్ సిటీ, గచ్చిబౌలి మధ్య ప్రశాంతమైన వీధులు'),
  ('hyderabad', 'hitech-city',  'The IT hub itself, on the blue metro line',        'ఐటీ కేంద్రం, బ్లూ మెట్రో లైన్‌పై'),
  ('hyderabad', 'ameerpet',     'Coaching institutes and the metro interchange',    'కోచింగ్ సంస్థలు, మెట్రో ఇంటర్‌చేంజ్'),
  ('hyderabad', 'sr-nagar',     'Beside Ameerpet''s institutes, on the metro',      'అమీర్‌పేట్ సంస్థల పక్కనే, మెట్రోపై'),
  ('hyderabad', 'kukatpally',   'Near JNTU, with metro and bus links',              'జేఎన్‌టీయూకి దగ్గర, మెట్రో, బస్సు సౌకర్యం'),
  ('hyderabad', 'begumpet',     'Central, with quick links across the city',        'నగరం మధ్యలో, అన్ని వైపులకు సులువు'),
  ('hyderabad', 'dilsukhnagar', 'East-side hub with colleges and the metro',        'కాలేజీలు, మెట్రో ఉన్న తూర్పు కేంద్రం'),
  ('hyderabad', 'miyapur',      'End of the red metro line, near JNTU',             'రెడ్ మెట్రో లైన్ చివర, జేఎన్‌టీయూకి దగ్గర'),
  ('hyderabad', 'manikonda',    'Residential, close to the Financial District',     'నివాస ప్రాంతం, ఫైనాన్షియల్ డిస్ట్రిక్ట్‌కు దగ్గర'),
  ('hyderabad', 'secunderabad', 'Around the railway station and the cantonment',    'రైల్వే స్టేషన్, కంటోన్మెంట్ చుట్టూ'),
  ('vijayawada', 'benz-circle', 'City centre, near offices and colleges',           'నగర కేంద్రం, ఆఫీసులు, కాలేజీలకు దగ్గర'),
  ('visakhapatnam', 'mvp-colony', 'Close to Andhra University and the beach road',  'ఆంధ్రా విశ్వవిద్యాలయం, బీచ్ రోడ్‌కు దగ్గర'),
  ('visakhapatnam', 'dwaraka-nagar', 'Central, beside the main bus station',         'నగర కేంద్రం, ప్రధాన బస్ స్టేషన్ పక్కనే')
) AS v(city_slug, slug, blurb, blurb_te)
WHERE l.city_slug = v.city_slug AND l.slug = v.slug;
