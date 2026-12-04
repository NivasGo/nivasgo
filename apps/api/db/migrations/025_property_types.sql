-- 025_property_types: what kind of place a listing is, as data (section 4 of the brand upgrade).
-- NivasGo lists places to live: PGs, hostels, co-living and student housing, with more types later. The
-- types and their labels (en, te, hi) live in a lookup table instead of an enum, so adding a type is a row,
-- not a migration of every query. "Who can stay" (gender_policy: women / men / anyone) stays separate.

CREATE TABLE property_types (
    key       text PRIMARY KEY CHECK (key ~ '^[a-z][a-z_]{1,30}$'),
    label_en  text NOT NULL CHECK (length(label_en) BETWEEN 2 AND 40),
    label_te  text NOT NULL CHECK (length(label_te) BETWEEN 2 AND 40),
    label_hi  text NOT NULL CHECK (length(label_hi) BETWEEN 2 AND 40),
    icon      text NOT NULL CHECK (icon ~ '^[a-z][a-z0-9-]{1,30}$'),
    sort      int  NOT NULL UNIQUE
);

INSERT INTO property_types (key, label_en, label_te, label_hi, icon, sort) VALUES
  ('pg',              'PG',              'PG',              'पीजी',           'bed',       10),
  ('hostel',          'Hostel',          'హాస్టల్',          'हॉस्टल',          'bunk-bed',  20),
  ('coliving',        'Co-living',       'కో-లివింగ్',        'को-लिविंग',       'sofa',      30),
  ('student_housing', 'Student housing', 'విద్యార్థి వసతి',   'छात्र आवास',      'book-open', 40);

-- properties.kind: enum -> text that must be a known type. Existing rows keep their value (every enum
-- value is a key above); new rows still default to 'pg'.
ALTER TABLE properties ALTER COLUMN kind DROP DEFAULT;
ALTER TABLE properties ALTER COLUMN kind TYPE text USING kind::text;
ALTER TABLE properties ALTER COLUMN kind SET DEFAULT 'pg';
ALTER TABLE properties ADD CONSTRAINT properties_kind_fkey FOREIGN KEY (kind) REFERENCES property_types (key);
DROP TYPE property_kind;

CREATE INDEX properties_kind_idx ON properties (kind);
