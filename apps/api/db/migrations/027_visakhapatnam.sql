-- 027_visakhapatnam: the third city (section 11). Localities and a few landmarks people search by. Additive
-- reference data, like the cities in 011; the footer shows a city only once it has places.

INSERT INTO cities (slug, name, name_te, state, centroid) VALUES
  ('visakhapatnam', 'Visakhapatnam', 'విశాఖపట్నం', 'Andhra Pradesh', pt(17.6868, 83.2185));

INSERT INTO localities (city_slug, slug, name, name_te, centroid, popular) VALUES
  ('visakhapatnam', 'mvp-colony',      'MVP Colony',      'ఎంవీపీ కాలనీ',      pt(17.7425, 83.3360), true),
  ('visakhapatnam', 'dwaraka-nagar',   'Dwaraka Nagar',   'ద్వారకా నగర్',      pt(17.7290, 83.3080), true),
  ('visakhapatnam', 'madhurawada',     'Madhurawada',     'మధురవాడ',          pt(17.8170, 83.3470), true),
  ('visakhapatnam', 'gajuwaka',        'Gajuwaka',        'గాజువాక',          pt(17.6960, 83.2110), true),
  ('visakhapatnam', 'siripuram',       'Siripuram',       'సిరిపురం',          pt(17.7200, 83.3170), false),
  ('visakhapatnam', 'seethammadhara',  'Seethammadhara',  'సీతమ్మధార',        pt(17.7420, 83.3130), false),
  ('visakhapatnam', 'rushikonda',      'Rushikonda',      'రుషికొండ',          pt(17.7820, 83.3850), false),
  ('visakhapatnam', 'maddilapalem',    'Maddilapalem',    'మద్దిలపాలెం',       pt(17.7380, 83.3210), false);

INSERT INTO landmarks (city_slug, slug, name, name_te, kind, location) VALUES
  ('visakhapatnam', 'andhra-university',  'Andhra University',          'ఆంధ్రా విశ్వవిద్యాలయం',   'college', pt(17.7290, 83.3210)),
  ('visakhapatnam', 'gitam-university',   'GITAM University',           'గీతం విశ్వవిద్యాలయం',     'college', pt(17.7810, 83.3770)),
  ('visakhapatnam', 'vizag-station',      'Visakhapatnam Railway Station', 'విశాఖపట్నం రైల్వే స్టేషన్', 'transit', pt(17.7215, 83.2900)),
  ('visakhapatnam', 'rushikonda-it-park', 'Rushikonda IT Park',         'రుషికొండ ఐటీ పార్క్',      'office',  pt(17.8000, 83.3800));

INSERT INTO place_aliases (city_slug, alias, locality_slug) VALUES
  ('visakhapatnam', 'mvp', 'mvp-colony');
