-- 037_data_truth: two listing claims the data has to back up (2026-12-05 click-through).
--
-- 1. "Veg only" with a non-veg menu. A listing marked veg_only must not list non-veg dishes (chicken, egg,
--    fish, ...). menu_non_veg_items() finds them in the free-text weekly menu (English and Telugu words), and
--    a trigger refuses the change with the constraint name `properties_veg_only_menu` (the API answers
--    422 veg_only_menu_has_non_veg). Existing listings that already contradict their menu stop claiming
--    "veg only" here: the menu the owner typed is the more specific fact, and a vegetarian tenant must not be
--    told a kitchen that serves chicken is veg-only. Owners can mark it again once the menu is vegetarian.
--
-- 2. The Safe Stay badge said "Active" while no current resident had police verification. The badge now also
--    needs every current resident (moved in, not moved out) police-verified; otherwise its reasons carry
--    `police_verification:<n>_not_verified`. The owner dashboard, compliance page, search and the public
--    listing all read this one view, so they agree.

CREATE FUNCTION menu_non_veg_items(menu jsonb) RETURNS text[]
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
    SELECT coalesce(array_agg(DISTINCT dish ORDER BY dish), '{}')
    FROM jsonb_each(CASE WHEN jsonb_typeof(menu) = 'object' THEN menu ELSE '{}'::jsonb END) AS d(day, meals),
         jsonb_each_text(CASE WHEN jsonb_typeof(d.meals) = 'object' THEN d.meals ELSE '{}'::jsonb END) AS m(meal, dish)
    WHERE lower(dish) ~ '\m(chicken|mutton|lamb|beef|pork|fish|prawns?|shrimps?|crabs?|eggs?|omelett?es?|meat|keema|kheema|non[- ]?veg)\M'
       OR dish ~ '(చికెన్|కోడి|మటన్|మాంసం|చేప|రొయ్య|గుడ్డు|గుడ్లు|ఆమ్లెట్|ఎగ్)'
$$;

COMMENT ON FUNCTION menu_non_veg_items(jsonb) IS
    'Dishes in a weekly food_menu that name meat, fish or egg (English and Telugu words).';

UPDATE properties SET veg_only = false, updated_at = now()
WHERE veg_only AND cardinality(menu_non_veg_items(food_menu)) > 0;

CREATE FUNCTION properties_veg_only_menu() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.veg_only AND cardinality(menu_non_veg_items(NEW.food_menu)) > 0 THEN
        RAISE EXCEPTION 'a veg-only listing cannot have non-veg dishes on its menu'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'properties_veg_only_menu';
    END IF;
    RETURN NEW;
END $$;

CREATE TRIGGER properties_veg_only_menu
    BEFORE INSERT OR UPDATE OF veg_only, food_menu ON properties
    FOR EACH ROW EXECUTE FUNCTION properties_veg_only_menu();

CREATE OR REPLACE VIEW safe_stay_badge AS
WITH docs AS (
    SELECT property_id, rules_version,
           array_agg(doc_type::text || ':' || status ORDER BY doc_type)
               FILTER (WHERE status NOT IN ('valid', 'expiring')) AS doc_problems
    FROM compliance_status GROUP BY property_id, rules_version
), cctv AS (
    SELECT DISTINCT ON (property_id) property_id, checked_at, cameras_total, cameras_working
    FROM cctv_checks ORDER BY property_id, checked_at DESC
), police AS (
    -- Current residents (moved in, not moved out) without police verification.
    SELECT r.property_id, count(*) AS not_verified
    FROM stays s
    JOIN beds b ON b.id = s.bed_id
    JOIN rooms r ON r.id = b.room_id
    JOIN residents res ON res.id = s.resident_id
    WHERE s.move_out_date IS NULL AND s.move_in_date <= current_date
      AND res.police_verification <> 'verified'
    GROUP BY r.property_id
)
SELECT d.property_id, d.rules_version,
       (d.doc_problems IS NULL
        AND c.checked_at > now() - interval '7 days'
        AND c.cameras_working = c.cameras_total
        AND pol.not_verified IS NULL) AS eligible,
       coalesce(d.doc_problems, '{}')
       || CASE WHEN c.checked_at IS NULL THEN ARRAY['cctv:never_checked']
               WHEN c.checked_at <= now() - interval '7 days' THEN ARRAY['cctv:check_overdue']
               WHEN c.cameras_working < c.cameras_total
                    THEN ARRAY['cctv:' || (c.cameras_total - c.cameras_working) || '_not_working']
               ELSE '{}'::text[] END
       || CASE WHEN pol.not_verified IS NOT NULL
               THEN ARRAY['police_verification:' || pol.not_verified || '_not_verified']
               ELSE '{}'::text[] END AS reasons,
       c.checked_at AS last_cctv_check
FROM docs d LEFT JOIN cctv c USING (property_id) LEFT JOIN police pol USING (property_id);
