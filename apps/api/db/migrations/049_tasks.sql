-- Tasks (docs/adr/0032 §3): the owner's to-do list per property, shared with wardens and staff.
--
-- * A task has a title the owner typed, or a title key (starter and system tasks) whose words live in
--   @nivasgo/i18n (tasks.title.<key>), so each reader sees it in their own language.
-- * Assignee: a user with an active owner, warden or staff grant for the property's operator (trigger).
--   NULL means "anyone on the team" (owners and wardens see it; staff only see tasks assigned to them).
-- * Repeat: completing a repeating task creates the next one (app/tasks.py); previous_task_id is unique, so a
--   task can never be followed twice.
-- * System tasks are made and closed by the worker (app/tasks.py: sync_system_tasks). system_key names the
--   cause ('rent_overdue:<property>', 'hold_expiring:<booking>', ...); one open task per cause. The reason
--   line is a key + parameters (counts, dates, BK-/MI- references, room labels): never a person's name.
-- * Starter tasks: every property gets six when it is created (trigger below); existing properties get them
--   here.

CREATE TABLE tasks (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    property_id      uuid NOT NULL REFERENCES properties(id),
    title            text CHECK (length(btrim(title)) BETWEEN 2 AND 120),
    title_key        text CHECK (title_key ~ '^[a-z_]{3,40}$'),
    due_on           date NOT NULL,
    assignee_id      uuid REFERENCES users(id),
    repeat           text NOT NULL DEFAULT 'none' CHECK (repeat IN ('none', 'daily', 'weekly', 'monthly')),
    status           text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done')),
    done_by          uuid REFERENCES users(id),
    done_at          timestamptz,
    source           text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'starter', 'system')),
    system_key       text CHECK (length(system_key) <= 120),
    reason_key       text CHECK (reason_key ~ '^[a-z_]{3,40}$'),
    reason_params    jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(reason_params) = 'object'),
    previous_task_id uuid UNIQUE REFERENCES tasks(id),
    created_by       uuid REFERENCES users(id),
    created_at       timestamptz NOT NULL DEFAULT now(),
    updated_at       timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT task_has_one_title CHECK ((title IS NULL) <> (title_key IS NULL)),
    CONSTRAINT task_typed_title_is_manual CHECK (title IS NULL OR source = 'manual'),
    CONSTRAINT task_done_complete CHECK ((status = 'done') = (done_at IS NOT NULL)
                                         AND (done_by IS NULL OR status = 'done')),
    CONSTRAINT task_system_has_key CHECK ((source = 'system') = (system_key IS NOT NULL)),
    CONSTRAINT task_system_has_reason CHECK (source <> 'system' OR reason_key IS NOT NULL),
    CONSTRAINT task_system_never_repeats CHECK (source <> 'system' OR repeat = 'none')
);
CREATE UNIQUE INDEX one_open_task_per_cause ON tasks (system_key) WHERE status = 'open';
CREATE INDEX tasks_open_by_property ON tasks (property_id, due_on) WHERE status = 'open';
CREATE INDEX tasks_assignee ON tasks (assignee_id, due_on) WHERE status = 'open';
CREATE INDEX tasks_done ON tasks (property_id, done_at DESC) WHERE status = 'done';

COMMENT ON TABLE tasks IS 'Owner to-do list per property (docs/adr/0032 §3); system tasks come from the worker';
COMMENT ON COLUMN tasks.title_key IS 'Starter/system title: i18n tasks.title.<key>, shown in the reader''s language';
COMMENT ON COLUMN tasks.reason_params IS 'Counts, dates, readable references and room labels only: no names';

-- The assignee works for the property's operator (owner, warden or staff grant, not revoked).
CREATE FUNCTION task_assignee_on_team() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.assignee_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM role_grants g JOIN properties p ON p.operator_id = g.operator_id
        WHERE p.id = NEW.property_id AND g.user_id = NEW.assignee_id AND g.revoked_at IS NULL
          AND g.role IN ('owner', 'warden', 'staff')) THEN
        RAISE EXCEPTION 'the assignee is not on this property''s team' USING ERRCODE = 'check_violation',
            CONSTRAINT = 'task_assignee_on_team';
    END IF;
    NEW.updated_at := now();
    RETURN NEW;
END $$;
CREATE TRIGGER tasks_assignee_on_team BEFORE INSERT OR UPDATE OF assignee_id, property_id ON tasks
    FOR EACH ROW EXECUTE FUNCTION task_assignee_on_team();

-- A task never moves to another property, never changes where it came from, and a done task stays done.
CREATE FUNCTION task_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.property_id <> OLD.property_id OR NEW.source <> OLD.source
       OR NEW.system_key IS DISTINCT FROM OLD.system_key OR NEW.created_by IS DISTINCT FROM OLD.created_by THEN
        RAISE EXCEPTION 'a task keeps its property and origin' USING ERRCODE = 'check_violation';
    END IF;
    IF OLD.status = 'done' THEN
        RAISE EXCEPTION 'a done task is not changed' USING ERRCODE = 'check_violation',
            CONSTRAINT = 'task_done_is_final';
    END IF;
    NEW.updated_at := now();
    RETURN NEW;
END $$;
CREATE TRIGGER tasks_guard BEFORE UPDATE ON tasks FOR EACH ROW EXECUTE FUNCTION task_guard();

-- The next day-of-month `d` on or after `from_day` (short months use their last day).
CREATE FUNCTION next_day_of_month(from_day date, d int) RETURNS date LANGUAGE sql IMMUTABLE AS $$
    SELECT CASE WHEN this_month >= from_day THEN this_month ELSE next_month END
    FROM (SELECT least(date_trunc('month', from_day)::date + (d - 1),
                       (date_trunc('month', from_day) + interval '1 month - 1 day')::date) AS this_month,
                 least((date_trunc('month', from_day) + interval '1 month')::date + (d - 1),
                       (date_trunc('month', from_day) + interval '2 months - 1 day')::date) AS next_month) x
$$;

-- The six starter tasks (titles in @nivasgo/i18n tasks.title.<key>).
CREATE FUNCTION add_starter_tasks(p_property uuid) RETURNS void LANGUAGE sql AS $$
    INSERT INTO tasks (property_id, title_key, due_on, repeat, source)
    SELECT p_property, k, due, r, 'starter'
    FROM (SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date AS today) t,
         LATERAL (VALUES ('confirm_beds', t.today, 'daily'),
                         ('collect_rent', next_day_of_month(t.today, 5), 'monthly'),
                         ('electricity_bill', next_day_of_month(t.today, 10), 'monthly'),
                         ('water_tank', next_day_of_month(t.today, 20), 'monthly'),
                         ('fire_extinguisher', next_day_of_month(t.today, 15), 'monthly'),
                         ('police_verification', t.today + 7 - extract(isodow FROM t.today)::int, 'weekly')
                 ) v(k, due, r)
$$;

CREATE FUNCTION properties_starter_tasks() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    PERFORM add_starter_tasks(NEW.id);
    RETURN NULL;
END $$;
CREATE TRIGGER properties_starter_tasks AFTER INSERT ON properties
    FOR EACH ROW EXECUTE FUNCTION properties_starter_tasks();

-- Existing properties get theirs now.
SELECT add_starter_tasks(id) FROM properties;
