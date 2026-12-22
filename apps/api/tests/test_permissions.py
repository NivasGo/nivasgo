"""The role table (docs/adr/0029): what each role may do, pinned, and no role-name checks outside it."""
import ast
import pathlib

from app import permissions as perm
from app.main import app
from app.uploads import PURPOSES
from tests.test_access_sweep import api_routes, permission_of

APP_DIR = pathlib.Path(__file__).resolve().parent.parent / "app"

# Changing who can do what is a reviewed change: update this table in the same PR, with the reason.
EXPECTED = {
    # visits.request removed (Srini, 2026-12-11): schedule visit is open to any signed-in account, as booking is.
    "tenant": {"reviews.write", "disputes.report", "my_data.request",
               "waitlist.join", "saved_places.manage", "complaints.raise"},
    "owner": {"properties.create", "properties.read", "properties.manage", "rooms.create", "listings.publish",
              "residents.read", "residents.manage", "ledger.read", "ledger.write", "ledger.reverse",
              "billing.run", "bookings.manage", "bookings.mark_paid", "compliance.read", "compliance.record",
              "compliance.manage", "dashboard.read", "reports.read", "reviews.read", "reviews.reply",
              "team.manage", "plan.read", "plan.manage",
              "book.read", "book.write", "book.reverse", "book.manage",  # plan.*, book.*: ADR 0031, 0032
              "expenses.submit", "expenses.approve", "staff.manage",  # staff and expense claims: ADR 0032 §2
              "tasks.read", "tasks.manage", "complaints.manage",  # tasks: ADR 0032 §3
              "payment_settings.manage",  # owner only: UPI IDs, ways to pay, hold time (ADR 0034)
              "payments.receive",  # Pay by UPI Received / Not received: owner and warden, never staff (0034)
              "meter_readings.read", "meter_readings.write"},  # electricity readings: owner + warden (0038)
    "warden": {"properties.read", "properties.manage", "residents.read", "residents.manage", "ledger.read",
               "ledger.write", "bookings.manage", "compliance.read", "compliance.record", "dashboard.read",
               "reviews.read", "book.read", "book.write", "expenses.submit", "tasks.read", "tasks.manage",
               "complaints.manage", "payments.receive", "meter_readings.read", "meter_readings.write"},
    # staff: their own expense claims and the tasks assigned to them (ADR 0032)
    "staff": {"properties.read", "compliance.read", "expenses.submit", "tasks.read", "complaints.manage"},
    "platform_admin": {"platform.overview", "bookings.support", "bookings.cancel", "disputes.resolve",
                       "templates.read", "users.read", "support_tickets.manage",
                       "data_requests.manage", "files.review", "finance.read", "finance.reconcile",
                       "payments.refund", "payouts.configure", "photos.moderate", "reviews.moderate",
                       "listings.moderate", "compliance.verify", "platform_fee.set", "integrations.manage",
                       "flags.set", "audit.read", "users.manage", "users.export", "data_requests.close",
                       "authority.admin", "authority.approve", "team.manage", "pricing.read", "pricing.manage",
                       "upi_ids.check", "payments.rules"},
    "support": {"platform.overview", "bookings.support", "bookings.cancel", "disputes.resolve", "templates.read",
                "users.read",
                "data_requests.manage", "files.review", "support_tickets.manage"},
    "finance": {"platform.overview", "bookings.support", "finance.read", "finance.reconcile", "payments.refund",
                "payouts.configure", "pricing.read",
                "upi_ids.check", "payments.rules"},  # finance sees pricing; only platform_admin changes it
    "moderator": {"platform.overview", "photos.moderate", "reviews.moderate", "listings.moderate", "files.review"},
    "authority_user": {"authority.read", "authority.request", "authority.residents"},
}
SCOPES = {"tenant": "self", "owner": "operator", "warden": "operator", "staff": "operator",
          "platform_admin": "platform", "support": "platform", "finance": "platform", "moderator": "platform",
          "authority_user": "authority"}


def test_the_role_table_is_pinned():
    assert {name: set(role.permissions) for name, role in perm.ROLES.items()} == EXPECTED
    assert {name: role.scope for name, role in perm.ROLES.items()} == SCOPES
    assert {name for name, role in perm.ROLES.items() if role.totp_always} == {
        "platform_admin", "support", "finance", "moderator", "authority_user"}


def test_staff_never_get_personal_data():
    personal = {p for p in perm.ALL_PERMISSIONS if p.startswith(("residents.", "ledger.", "bookings.", "reports."))}
    assert not perm.ROLES["staff"].permissions & personal


def test_every_permission_is_used():
    """No dead permissions: each is required by a route, an upload purpose or a handler decision."""
    used = {permission_of(r) for r in api_routes(app.routes)} - {None}
    used |= {r.permission for r in PURPOSES.values()} | {r.read_permission for r in PURPOSES.values()} - {None}
    # read_private_file; cancelling unpaid / paid bookings (admin_cancel_booking)
    used |= {perm.FILES_REVIEW, perm.BOOKINGS_CANCEL, perm.PAYMENTS_REFUND}
    assert used == set(perm.ALL_PERMISSIONS), set(perm.ALL_PERMISSIONS) ^ used


ROLE_NAMES = set(perm.ROLES)


def _role_name_checks(tree: ast.AST) -> list[int]:
    """Comparisons of something `.role` against a role-name literal (`x.role == "owner"`, `g.role in (...)`)."""
    hits = []
    for node in ast.walk(tree):
        if not isinstance(node, ast.Compare):
            continue
        sides = [node.left, *node.comparators]
        has_role_attr = any(isinstance(s, ast.Attribute) and s.attr == "role" for s in sides)
        literals = {c.value for s in sides for c in ast.walk(s) if isinstance(c, ast.Constant)}
        if has_role_attr and literals & ROLE_NAMES:
            hits.append(node.lineno)
    return hits


def test_no_role_name_checks_outside_the_role_table():
    offenders = []
    for path in APP_DIR.rglob("*.py"):
        if path.name == "permissions.py":
            continue
        tree = ast.parse(path.read_text(encoding="utf-8"))
        offenders += [f"{path.relative_to(APP_DIR)}:{line}" for line in _role_name_checks(tree)]
        # require() takes a permission, never a role name.
        for node in ast.walk(tree):
            if isinstance(node, ast.Call) and getattr(node.func, "id", None) == "require":
                args = [a.value for a in node.args if isinstance(a, ast.Constant)]
                if set(args) & ROLE_NAMES or any(isinstance(a, ast.Starred) for a in node.args):
                    offenders.append(f"{path.relative_to(APP_DIR)}:{node.lineno} require({args})")
    assert not offenders, offenders


def test_canary_the_role_name_check_finds_one():
    """PLAYBOOK 34: the guard above must catch a planted role-name check."""
    planted = ast.parse('if user.role == "platform_admin":\n    pass\nif g.role in ("owner", "warden"):\n    pass\n')
    assert _role_name_checks(planted) == [1, 3]
