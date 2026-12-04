# Canaries for semgrep/nivasgo.yml (docs/PLAYBOOK.md rule 34), checked with `semgrep --test`: every line marked
# with a rule id below must be caught by that rule, and every line marked ok must not be.
# Never imported or run; not part of the app (ruff and pytest only look at app/, jobs/ and tests/).
# ruff: noqa
import os
import pickle
import subprocess

from fastapi import APIRouter, Depends
from psycopg import sql

from app.auth import current_user, require, require_authenticated

router = APIRouter()


def shell_true(name):
    # ruleid: nivasgo-subprocess-shell-true
    subprocess.run(f"convert {name} out.webp", shell=True)
    # ruleid: nivasgo-subprocess-shell-true
    os.system("rm -rf /tmp/" + name)
    # ok: nivasgo-subprocess-shell-true
    subprocess.run(["convert", name, "out.webp"], check=True)


def unpickle(blob, fh):
    # ruleid: nivasgo-pickle-loads
    pickle.loads(blob)
    # ruleid: nivasgo-pickle-loads
    pickle.load(fh)


def sql_formatting(conn, phone, table):
    # ruleid: nivasgo-sql-built-with-string-formatting
    conn.execute(f"SELECT * FROM users WHERE phone = '{phone}'")
    # ruleid: nivasgo-sql-built-with-string-formatting
    conn.execute("SELECT * FROM users WHERE phone = '%s'" % phone)
    # ruleid: nivasgo-sql-built-with-string-formatting
    conn.execute("SELECT * FROM users WHERE phone = '{}'".format(phone))
    # ruleid: nivasgo-sql-built-with-string-formatting
    conn.execute("SELECT * FROM users WHERE phone = " + phone)
    query = f"DELETE FROM {table} WHERE phone = '{phone}'"
    # ruleid: nivasgo-sql-built-with-string-formatting
    conn.execute(query)
    # ok: nivasgo-sql-built-with-string-formatting
    conn.execute("SELECT * FROM users WHERE phone = %s", (phone,))
    # ok: nivasgo-sql-built-with-string-formatting
    conn.execute(sql.SQL("SELECT count(*) FROM {}").format(sql.Identifier(table)))
    where = "AND active" if phone else ""
    # ok: nivasgo-sql-built-with-string-formatting
    conn.execute(f"{USER_SELECT} WHERE phone = %s {where}", (phone,))
    # ok: nivasgo-sql-built-with-string-formatting
    row = conn.execute("SELECT name FROM operators WHERE id = %s", (phone,)).fetchone()
    # ok: nivasgo-sql-built-with-string-formatting
    conn.execute("SELECT * FROM properties WHERE name = %s", (row["name"],))


def sql_from_a_body(conn, body):
    order = "name" if body.sort == "name" else "created_at"
    # ok: nivasgo-sql-built-with-string-formatting
    conn.execute(f"SELECT * FROM properties ORDER BY {order}")
    # ruleid: nivasgo-sql-built-with-string-formatting
    conn.execute(f"SELECT * FROM properties WHERE city = '{body.city}'")
    where = STATES[body.state]
    # ok: nivasgo-sql-built-with-string-formatting
    conn.execute(f"SELECT * FROM properties WHERE {where}")


STATES = {"listed": "listed_at IS NOT NULL", "unlisted": "listed_at IS NULL"}


USER_SELECT = "SELECT id, phone FROM users"


# ruleid: nivasgo-route-without-access-policy
@router.get("/v1/owner/residents")
def list_residents_canary():
    return []


# ruleid: nivasgo-route-without-access-policy
@router.post("/v1/admin/users/{user_id}/grants")
def add_grant_canary(user_id: str, body: dict):
    return {}


# ok: nivasgo-route-without-access-policy
@router.get("/v1/owner/properties")
def list_properties_canary(user=Depends(require("owner", "warden"))):
    return []


# ok: nivasgo-route-without-access-policy
@router.get("/v1/me/thing")
def my_thing_canary(user: object = Depends(require_authenticated)):
    return {}


# ok: nivasgo-route-without-access-policy
@router.get("/v1/me/other")
def my_other_canary(user: object = Depends(current_user)):
    return {}


# ok: nivasgo-route-without-access-policy
@router.get("/v1/health")
def health():
    return {"status": "ok"}
