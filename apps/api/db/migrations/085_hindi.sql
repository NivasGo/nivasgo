-- Hindi ('hi') as a third language. Every CHECK that allows only English and Telugu on a language column
-- (users, residents, notification_templates, consent_challenges, guest_requests ...) also takes 'hi'.
-- Found by definition, so no table is missed; the constraint keeps its name.
DO $$
DECLARE
    c record;
BEGIN
    FOR c IN
        SELECT conrelid::regclass AS tbl, conname, pg_get_constraintdef(oid) AS def
        FROM pg_constraint
        WHERE contype = 'c'
          AND pg_get_constraintdef(oid) ~ '\mlanguage\M'
          AND pg_get_constraintdef(oid) LIKE '%''en''::text, ''te''::text]%'
          AND pg_get_constraintdef(oid) NOT LIKE '%''hi''%'
    LOOP
        EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', c.tbl, c.conname);
        EXECUTE format('ALTER TABLE %s ADD CONSTRAINT %I %s', c.tbl, c.conname,
                       replace(c.def, '''te''::text]', '''te''::text, ''hi''::text]'));
    END LOOP;
END $$;
