-- Undo "Mark done" (follow-up 5, 2026-12-06; docs/adr/0032 §3). A task a person marked done by mistake may be
-- reopened within 24 hours (app/tasks.py: REOPEN_HOURS; the API also checks who may: owners and wardens, or the
-- person who marked it done). Tasks NivasGo opened itself (source 'system') stay closed: the worker opens a new
-- one if the cause comes back. Reopening changes only status, done_by and done_at. A repeating task keeps the
-- next task it already made; previous_task_id is unique, so marking it done again makes no second one.

CREATE OR REPLACE FUNCTION task_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.property_id <> OLD.property_id OR NEW.source <> OLD.source
       OR NEW.system_key IS DISTINCT FROM OLD.system_key OR NEW.created_by IS DISTINCT FROM OLD.created_by THEN
        RAISE EXCEPTION 'a task keeps its property and origin' USING ERRCODE = 'check_violation';
    END IF;
    IF OLD.status = 'done' THEN
        IF NEW.status = 'open' AND NEW.done_at IS NULL AND NEW.done_by IS NULL
           AND OLD.source <> 'system' AND OLD.done_by IS NOT NULL
           AND OLD.done_at > now() - interval '24 hours'
           AND (NEW.title, NEW.title_key, NEW.due_on, NEW.assignee_id, NEW.repeat, NEW.reason_key,
                NEW.reason_params, NEW.previous_task_id)
               IS NOT DISTINCT FROM (OLD.title, OLD.title_key, OLD.due_on, OLD.assignee_id, OLD.repeat,
                                     OLD.reason_key, OLD.reason_params, OLD.previous_task_id) THEN
            NEW.updated_at := now();
            RETURN NEW;
        END IF;
        RAISE EXCEPTION 'a done task is not changed (a person''s task may be reopened within 24 hours)'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'task_done_is_final';
    END IF;
    NEW.updated_at := now();
    RETURN NEW;
END $$;
