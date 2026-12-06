"""Tasks (docs/adr/0032 §3): the to-do list per property for owners, wardens and staff.

`tasks.read`: owners and wardens see every task of their operator; staff see only the tasks assigned to them
(and may mark those done). `tasks.manage` (owner, warden): add, assign, change. Starter and system task titles
are keys (`title_key`) the clients translate; system tasks are opened and closed by the worker (app/tasks.py).
Every write is in audit_log (never the typed title: it is free text).
"""
from __future__ import annotations

from datetime import date, datetime
from typing import Literal
from uuid import UUID

import psycopg
from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field, field_validator

from app import tasks as task_rules
from app.auth import CurrentUser, active_operator, audit, load_property, require
from app.db import get_conn
from app.errors import ApiError
from app.pagination import Page, PageParams, decode_cursor, make_page, page_params
from app.permissions import TASKS_MANAGE

router = APIRouter(prefix="/tasks", tags=["owner"])

Repeat = Literal["none", "daily", "weekly", "monthly"]
View = Literal["today", "upcoming", "done"]


class TaskPerson(BaseModel):
    id: UUID
    name: str | None
    role: Literal["owner", "warden", "staff"]


class TaskOut(BaseModel):
    id: UUID
    property_id: UUID
    property_name: str
    title: str | None = Field(description="Typed by a person; null when title_key is set")
    title_key: str | None = Field(description="Starter or system task: i18n tasks.title.<key>")
    due_on: date
    overdue: bool = Field(description="Open and due before today (IST)")
    assignee: TaskPerson | None = Field(description="Null: anyone on the team")
    repeat: Repeat
    status: Literal["open", "done"]
    source: Literal["manual", "starter", "system"]
    reason_key: str | None = Field(description="System tasks: i18n tasks.reason.<key>")
    reason_params: dict[str, str | int | None] = Field(
        description="Counts, dates, BK-/MI- references, room and bed labels; never a person's name")
    done_at: datetime | None
    done_by_name: str | None = Field(description="Null on a done task: closed by NivasGo when the cause went away")
    can_change: bool = Field(description="The caller may edit or reassign it (owners and wardens)")
    can_reopen: bool = Field(description="Done by a person within the last 24 hours, and the caller manages tasks "
                                         "or marked it done: POST /v1/tasks/{id}/reopen undoes Mark done")


class TaskDone(BaseModel):
    task: TaskOut
    next_task: TaskOut | None = Field(description="The next one, for a repeating task")


class TaskSummary(BaseModel):
    today: int = Field(description="Open, due today")
    overdue: int = Field(description="Open, due before today")
    upcoming: int = Field(description="Open, due after today")
    done_today: int


class TaskIn(BaseModel):
    property_id: UUID
    title: str = Field(min_length=2, max_length=120)
    due_on: date
    assignee_id: UUID | None = None
    repeat: Repeat = "none"

    @field_validator("title")
    @classmethod
    def trimmed(cls, v: str) -> str:
        v = " ".join(v.split())
        if len(v) < 2:
            raise ValueError("Write at least 2 characters")
        return v


class TaskUpdateIn(BaseModel):
    """Only the fields sent change. `assignee_id: null` makes it anyone's."""
    title: str | None = Field(default=None, min_length=2, max_length=120)
    due_on: date | None = None
    assignee_id: UUID | None = None
    repeat: Repeat | None = None


class TaskAssignees(BaseModel):
    items: list[TaskPerson]


_SELECT = """
    SELECT t.*, p.name AS property_name, p.operator_id,
           u.name AS assignee_name, d.name AS done_by_name,
           (SELECT g.role::text FROM role_grants g
            WHERE g.user_id = t.assignee_id AND g.operator_id = p.operator_id AND g.revoked_at IS NULL
              AND g.role IN ('owner', 'warden', 'staff')
            ORDER BY array_position(ARRAY['owner', 'warden', 'staff'], g.role::text) LIMIT 1) AS assignee_role
    FROM tasks t JOIN properties p ON p.id = t.property_id
    LEFT JOIN users u ON u.id = t.assignee_id LEFT JOIN users d ON d.id = t.done_by"""


def _manages(user: CurrentUser, operator_id: UUID) -> bool:
    return user.can(TASKS_MANAGE, operator_id=operator_id)


def _out(row: dict, user: CurrentUser, today: date) -> dict:
    assignee = None
    if row["assignee_id"]:
        assignee = {"id": row["assignee_id"], "name": row["assignee_name"], "role": row["assignee_role"] or "staff"}
    manages = _manages(user, row["operator_id"])
    return {**row, "assignee": assignee, "overdue": row["status"] == "open" and row["due_on"] < today,
            "reason_params": row["reason_params"] or {}, "can_change": manages,
            "can_reopen": task_rules.reopenable(row) and (manages or row["done_by"] == user.id)}


# Shared with Today (routers/owner.py: owner_today), so both show tasks the same way.
TASKS_SELECT = _SELECT
task_out = _out


def _load(conn: psycopg.Connection, user: CurrentUser, task_id: UUID) -> dict:
    """The task, if the caller's operator owns it; staff only see their own (another's is a 404)."""
    row = conn.execute(_SELECT + " WHERE t.id = %s", (task_id,)).fetchone()
    if row is None or row["operator_id"] not in user.operator_ids:
        raise ApiError(404, "task_not_found")
    if not _manages(user, row["operator_id"]) and row["assignee_id"] != user.id:
        raise ApiError(404, "task_not_found")
    return row


def _check_assignee(conn: psycopg.Connection, operator_id: UUID, assignee_id: UUID | None) -> None:
    if assignee_id is None:
        return
    ok = conn.execute("""SELECT 1 FROM role_grants WHERE user_id = %s AND operator_id = %s AND revoked_at IS NULL
                         AND role IN ('owner', 'warden', 'staff')""", (assignee_id, operator_id)).fetchone()
    if not ok:
        raise ApiError(422, "task_assignee_invalid")


@router.get("", response_model=Page[TaskOut])
def list_tasks(view: View = "today", property_id: UUID | None = None,
               mine: bool = Query(default=False, description="Only tasks assigned to me"),
               page: PageParams = Depends(page_params), user: CurrentUser = Depends(require("tasks.read")),
               conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """today: open and due today or earlier (overdue first); upcoming: open, due later; done: newest first.
    Staff see only tasks assigned to them."""
    op = active_operator(user)
    if property_id is not None:
        load_property(conn, user, property_id)
    today = task_rules.today_ist()
    only_me = mine or not _manages(user, op)
    after = decode_cursor(page.cursor, scope=f"tasks_{view}")
    where = ["p.operator_id = %(op)s", "(%(prop)s::uuid IS NULL OR t.property_id = %(prop)s)",
             "(NOT %(me_only)s OR t.assignee_id = %(me)s)"]
    if view == "done":
        where += ["t.status = 'done'",
                  "(%(a0)s::timestamptz IS NULL OR (t.done_at, t.id) < (%(a0)s::timestamptz, %(a1)s::uuid))"]
        order = "t.done_at DESC, t.id DESC"
        key = lambda r: [r["done_at"].isoformat(), str(r["id"])]  # noqa: E731
    else:
        where += ["t.status = 'open'", "t.due_on <= %(today)s" if view == "today" else "t.due_on > %(today)s",
                  "(%(a0)s::date IS NULL OR (t.due_on, t.id) > (%(a0)s::date, %(a1)s::uuid))"]
        order = "t.due_on, t.id"
        key = lambda r: [r["due_on"].isoformat(), str(r["id"])]  # noqa: E731
    rows = conn.execute(
        f"{_SELECT} WHERE {' AND '.join(where)} ORDER BY {order} LIMIT %(n)s",  # noqa: S608 (fixed fragments)
        {"op": op, "prop": property_id, "me_only": only_me, "me": user.id, "today": today,
         "a0": after[0] if after else None, "a1": after[1] if after else None, "n": page.limit + 1}).fetchall()
    result = make_page(rows, page.limit, scope=f"tasks_{view}", key=key)
    result["items"] = [_out(r, user, today) for r in result["items"]]
    return result


@router.get("/summary", response_model=TaskSummary)
def tasks_summary(property_id: UUID | None = None, user: CurrentUser = Depends(require("tasks.read")),
                  conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Counts for the tabs and the dashboard (staff: their own tasks)."""
    op = active_operator(user)
    if property_id is not None:
        load_property(conn, user, property_id)
    row = conn.execute(
        """SELECT count(*) FILTER (WHERE t.status = 'open' AND t.due_on = %(today)s) AS today,
                  count(*) FILTER (WHERE t.status = 'open' AND t.due_on < %(today)s) AS overdue,
                  count(*) FILTER (WHERE t.status = 'open' AND t.due_on > %(today)s) AS upcoming,
                  count(*) FILTER (WHERE t.status = 'done'
                                   AND (t.done_at AT TIME ZONE 'Asia/Kolkata')::date = %(today)s) AS done_today
           FROM tasks t JOIN properties p ON p.id = t.property_id
           WHERE p.operator_id = %(op)s AND (%(prop)s::uuid IS NULL OR t.property_id = %(prop)s)
             AND (NOT %(me_only)s OR t.assignee_id = %(me)s)""",
        {"op": op, "prop": property_id, "me_only": not _manages(user, op), "me": user.id,
         "today": task_rules.today_ist()}).fetchone()
    return row


@router.get("/assignees", response_model=TaskAssignees)
def list_task_assignees(user: CurrentUser = Depends(require("tasks.manage")),
                        conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Who a task can be assigned to: the operator's owners, wardens and staff with an active grant."""
    rows = conn.execute(
        """SELECT DISTINCT ON (u.id) u.id, u.name, g.role::text AS role
           FROM role_grants g JOIN users u ON u.id = g.user_id
           WHERE g.operator_id = %s AND g.revoked_at IS NULL AND g.role IN ('owner', 'warden', 'staff') AND u.active
           ORDER BY u.id, array_position(ARRAY['owner', 'warden', 'staff'], g.role::text) LIMIT 200""",
        (active_operator(user),)).fetchall()
    order = {"owner": 0, "warden": 1, "staff": 2}
    return {"items": sorted(rows, key=lambda r: (order[r["role"]], r["name"] or ""))}


@router.post("", response_model=TaskOut, status_code=201)
def create_task(body: TaskIn, user: CurrentUser = Depends(require("tasks.manage")),
                conn: psycopg.Connection = Depends(get_conn, scope="function")):
    prop = load_property(conn, user, body.property_id)
    _check_assignee(conn, prop["operator_id"], body.assignee_id)
    task_id = conn.execute(
        """INSERT INTO tasks (property_id, title, due_on, assignee_id, repeat, source, created_by)
           VALUES (%s, %s, %s, %s, %s, 'manual', %s) RETURNING id""",
        (prop["id"], body.title, body.due_on, body.assignee_id, body.repeat, user.id)).fetchone()["id"]
    audit(conn, user.id, "task.create", "task", str(task_id),
          {"property_id": str(prop["id"]), "repeat": body.repeat, "assigned": body.assignee_id is not None})
    return _out(_load(conn, user, task_id), user, task_rules.today_ist())


@router.patch("/{task_id}", response_model=TaskOut)
def update_task(task_id: UUID, body: TaskUpdateIn, user: CurrentUser = Depends(require("tasks.manage")),
                conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Change the title (typed tasks), due date, assignee or repeat of an open task. Tasks made by NivasGo
    only take a new assignee or due date."""
    task = _load(conn, user, task_id)
    if task["status"] != "open":
        raise ApiError(409, "task_done")
    sent = body.model_fields_set
    if task["source"] == "system" and sent & {"title", "repeat"}:
        raise ApiError(409, "task_system_locked")
    if task["source"] == "starter" and "title" in sent:
        raise ApiError(409, "task_system_locked")
    changes: dict = {}
    if "title" in sent and body.title is not None:
        changes["title"] = " ".join(body.title.split())
    if "due_on" in sent and body.due_on is not None:
        changes["due_on"] = body.due_on
    if "repeat" in sent and body.repeat is not None:
        changes["repeat"] = body.repeat
    if "assignee_id" in sent:
        _check_assignee(conn, task["operator_id"], body.assignee_id)
        changes["assignee_id"] = body.assignee_id
    if changes:
        sets = ", ".join(f"{col} = %({col})s" for col in changes)  # column names from the fixed list above
        conn.execute(f"UPDATE tasks SET {sets} WHERE id = %(id)s", changes | {"id": task_id})  # noqa: S608
        audit(conn, user.id, "task.update", "task", str(task_id), {"fields": sorted(changes)})
    return _out(_load(conn, user, task_id), user, task_rules.today_ist())


@router.post("/{task_id}/done", response_model=TaskDone)
def complete_task(task_id: UUID, user: CurrentUser = Depends(require("tasks.read")),
                  conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Mark done (owners, wardens, or the staff member it is assigned to). A repeating task gets its next one."""
    task = conn.execute("SELECT * FROM tasks WHERE id = %s FOR UPDATE", (task_id,)).fetchone()
    loaded = _load(conn, user, task_id)
    if not task or loaded["status"] != "open":  # _load: staff only reach tasks assigned to them
        raise ApiError(409, "task_done")
    nxt = task_rules.complete(conn, task, user.id)
    audit(conn, user.id, "task.done", "task", str(task_id),
          {"property_id": str(task["property_id"]), "next_task_id": str(nxt["id"]) if nxt else None})
    today = task_rules.today_ist()
    return {"task": _out(_load(conn, user, task_id), user, today),
            "next_task": _out(_load(conn, user, nxt["id"]), user, today) if nxt else None}


@router.post("/{task_id}/reopen", response_model=TaskOut)
def reopen_task(task_id: UUID, user: CurrentUser = Depends(require("tasks.read")),
                conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Undo "Mark done" within 24 hours (owners and wardens, or the person who marked it done). Tasks NivasGo made
    and closed stay closed. A repeating task keeps its next task; marking it done again makes no second one."""
    conn.execute("SELECT 1 FROM tasks WHERE id = %s FOR UPDATE", (task_id,))
    task = _load(conn, user, task_id)  # another operator's, or a staff member's not assigned to them: 404
    if task["status"] != "done":
        raise ApiError(409, "task_not_done")
    if task["source"] == "system" or task["done_by"] is None:
        raise ApiError(409, "task_not_reopenable")
    if not _manages(user, task["operator_id"]) and task["done_by"] != user.id:
        raise ApiError(403, "forbidden")
    if not task_rules.reopenable(task):
        raise ApiError(409, "task_reopen_too_late")
    task_rules.reopen(conn, task_id)
    audit(conn, user.id, "task.reopen", "task", str(task_id), {"property_id": str(task["property_id"])})
    return _out(_load(conn, user, task_id), user, task_rules.today_ist())
