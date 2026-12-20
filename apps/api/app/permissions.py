"""What each role may do: the one place that maps roles to permissions and scopes (docs/adr/0029).

Endpoints ask for a permission (`require("residents.read")`), never a role name. A grant gives its role's
permissions within the grant's scope: one operator (owner/warden/staff), the caller's own records (tenant),
one authority organisation (authority_user), or the whole platform (platform staff, TOTP-verified).

These sets reproduce the access each role had before this table existed; tests/test_permissions.py pins them,
so a change here is a reviewed change to who can do what.
"""
from dataclasses import dataclass

SELF, OPERATOR, PLATFORM, AUTHORITY = "self", "operator", "platform", "authority"

# --- permissions ------------------------------------------------------------------------------------------
# Operator scope: one operator's properties and everything under them.
PROPERTIES_CREATE = "properties.create"
PROPERTIES_READ = "properties.read"          # PGs, rooms, beds, vacancy, photos (no personal data)
PROPERTIES_MANAGE = "properties.manage"      # edit PG, rooms, beds, visit hours, photos, vacancy
ROOMS_CREATE = "rooms.create"
LISTINGS_PUBLISH = "listings.publish"
RESIDENTS_READ = "residents.read"            # resident personal data, registers, bed map with names
RESIDENTS_MANAGE = "residents.manage"        # move-in/out, consent codes, notice, police verification
LEDGER_READ = "ledger.read"
LEDGER_WRITE = "ledger.write"                # record payments, pay links, rent reminders
LEDGER_REVERSE = "ledger.reverse"
BILLING_RUN = "billing.run"
PLAN_READ = "plan.read"                      # the operator's own NivasGo plan, bills and GST invoices
PLAN_MANAGE = "plan.manage"                  # choose a plan, pay a bill, AutoPay
PAYMENT_SETTINGS_MANAGE = "payment_settings.manage"  # UPI IDs, ways to pay per payment type, bed hold time (0034)
PAYMENTS_RECEIVE = "payments.receive"  # Pay by UPI: Received / Not received (owner + warden, never staff)
UPI_IDS_CHECK = "upi_ids.check"  # NivasGo checks a new UPI ID's name against the owner's details (0034)
BOOKINGS_MANAGE = "bookings.manage"          # answer visits and booking requests
BOOKINGS_MARK_PAID = "bookings.mark_paid"
COMPLIANCE_READ = "compliance.read"
COMPLIANCE_RECORD = "compliance.record"      # CCTV checks; read compliance files
COMPLIANCE_MANAGE = "compliance.manage"      # add compliance documents
DASHBOARD_READ = "dashboard.read"
REPORTS_READ = "reports.read"
REVIEWS_READ = "reviews.read"
REVIEWS_REPLY = "reviews.reply"
TASKS_READ = "tasks.read"                    # tasks; staff see only tasks assigned to them (ADR 0032 §3)
TASKS_MANAGE = "tasks.manage"                # add, assign and change tasks; see everyone's
TEAM_MANAGE = "team.manage"                  # owner: wardens/staff of their operator; platform_admin: any grant
BOOK_READ = "book.read"                      # money book: entries, balances, deposits held, bills (docs/adr/0032)
BOOK_WRITE = "book.write"                    # add income/expenses, cash counts, pay or skip a bill
BOOK_REVERSE = "book.reverse"                # reverse a money-book entry (with a reason)
BOOK_MANAGE = "book.manage"                  # categories, recurring expenses, opening balances
EXPENSES_SUBMIT = "expenses.submit"          # send an out-of-pocket expense with a receipt to the owner (0032 §2)
EXPENSES_APPROVE = "expenses.approve"        # approve (into the book) or reject with a reason
STAFF_MANAGE = "staff.manage"                # staff members, their salary and advances
COMPLAINTS_MANAGE = "complaints.manage"      # complaints: owners/wardens all; staff only those assigned (0032 §4)
METER_READINGS_READ = "meter_readings.read"  # monthly electricity meter readings and their charges (0038)
METER_READINGS_WRITE = "meter_readings.write"  # record or correct a reading (charges electricity in Pending rent)

# Self scope: the tenant's own records.
# Schedule visit and request to book need no permission: any signed-in account, never at its own property
# (Srini, 2026-12-11; app/requests.py works_at).
REVIEWS_WRITE = "reviews.write"
DISPUTES_REPORT = "disputes.report"
MY_DATA_REQUEST = "my_data.request"
WAITLIST_JOIN = "waitlist.join"              # "Notify me" on a full room type; see and leave own requests
COMPLAINTS_RAISE = "complaints.raise"        # a resident raises and follows complaints about their stay
SAVED_PLACES_MANAGE = "saved_places.manage"  # own "Distance from" places

# Platform scope (TOTP).
PLATFORM_OVERVIEW = "platform.overview"
COMPLIANCE_VERIFY = "compliance.verify"
PHOTOS_MODERATE = "photos.moderate"
REVIEWS_MODERATE = "reviews.moderate"
LISTINGS_MODERATE = "listings.moderate"
BOOKINGS_SUPPORT = "bookings.support"        # see bookings (support, finance)
BOOKINGS_CANCEL = "bookings.cancel"          # cancel an unpaid booking (support; finance only cancels paid ones)
DISPUTES_RESOLVE = "disputes.resolve"
FINANCE_READ = "finance.read"
FINANCE_RECONCILE = "finance.reconcile"
PAYMENTS_REFUND = "payments.refund"          # also: cancel a booking whose amount is paid
PAYOUTS_CONFIGURE = "payouts.configure"
PAYMENT_RULES = "payments.rules"            # allow or stop online payment by city, owner, type (0034)
PLATFORM_FEE_SET = "platform_fee.set"
TEMPLATES_READ = "templates.read"
INTEGRATIONS_MANAGE = "integrations.manage"
FLAGS_SET = "flags.set"
AUDIT_READ = "audit.read"
USERS_READ = "users.read"
USERS_MANAGE = "users.manage"
USERS_EXPORT = "users.export"
DATA_REQUESTS_MANAGE = "data_requests.manage"
DATA_REQUESTS_CLOSE = "data_requests.close"
FILES_REVIEW = "files.review"                 # read private files for verification (not ID documents)
AUTHORITY_ADMIN = "authority.admin"          # organisations, jurisdictions, request queue, reject, revoke
AUTHORITY_APPROVE = "authority.approve"
SUPPORT_TICKETS = "support_tickets.manage"   # read and close contact-form tickets (personal data)
PRICING_READ = "pricing.read"                # owner plans, categories, rules, Price check, preview (docs/adr/0031)
PRICING_MANAGE = "pricing.manage"            # change plans and categories; create, activate and end rules

# Authority scope (TOTP): the officer's organisation.
AUTHORITY_READ = "authority.read"            # jurisdiction compliance, no resident data
AUTHORITY_REQUEST = "authority.request"
AUTHORITY_RESIDENTS = "authority.residents"  # resident data of an approved, open request


@dataclass(frozen=True)
class Role:
    scope: str
    permissions: frozenset[str]
    totp_always: bool = False  # platform and authority roles; operator roles once they add an authenticator


_OPS = {PROPERTIES_READ, PROPERTIES_MANAGE, RESIDENTS_READ, RESIDENTS_MANAGE, LEDGER_READ, LEDGER_WRITE,
        BOOKINGS_MANAGE, COMPLIANCE_READ, COMPLIANCE_RECORD, DASHBOARD_READ, REVIEWS_READ, BOOK_READ, BOOK_WRITE,
        EXPENSES_SUBMIT, TASKS_READ, TASKS_MANAGE, COMPLAINTS_MANAGE, PAYMENTS_RECEIVE, METER_READINGS_READ,
        METER_READINGS_WRITE}
_SUPPORT_AND_ADMIN = {PLATFORM_OVERVIEW, BOOKINGS_SUPPORT, BOOKINGS_CANCEL, DISPUTES_RESOLVE, TEMPLATES_READ,
                      USERS_READ, DATA_REQUESTS_MANAGE, FILES_REVIEW, SUPPORT_TICKETS}
_FINANCE_AND_ADMIN = {PLATFORM_OVERVIEW, BOOKINGS_SUPPORT, FINANCE_READ, FINANCE_RECONCILE, PAYMENTS_REFUND,
                      PAYOUTS_CONFIGURE, PAYMENT_RULES, PRICING_READ, UPI_IDS_CHECK}
_MODERATION_AND_ADMIN = {PLATFORM_OVERVIEW, PHOTOS_MODERATE, REVIEWS_MODERATE, LISTINGS_MODERATE, FILES_REVIEW}

ROLES: dict[str, Role] = {
    "tenant": Role(SELF, frozenset({REVIEWS_WRITE, DISPUTES_REPORT,
                                    MY_DATA_REQUEST, WAITLIST_JOIN, SAVED_PLACES_MANAGE,
                                    COMPLAINTS_RAISE})),
    "owner": Role(OPERATOR, frozenset(_OPS | {PROPERTIES_CREATE, ROOMS_CREATE, LISTINGS_PUBLISH, LEDGER_REVERSE,
                                              BILLING_RUN, BOOKINGS_MARK_PAID, COMPLIANCE_MANAGE, REPORTS_READ,
                                              REVIEWS_REPLY, TEAM_MANAGE, PLAN_READ, PLAN_MANAGE,
                                              PAYMENT_SETTINGS_MANAGE, BOOK_REVERSE, BOOK_MANAGE, EXPENSES_APPROVE,
                                              STAFF_MANAGE})),
    "warden": Role(OPERATOR, frozenset(_OPS)),
    # Cooks and cleaners: the bed map with first names only; never resident personal data. They may send an
    # out-of-pocket expense to the owner (their own claims only) and see the tasks assigned to them.
    "staff": Role(OPERATOR, frozenset({PROPERTIES_READ, COMPLIANCE_READ, EXPENSES_SUBMIT, TASKS_READ,
                                       COMPLAINTS_MANAGE})),
    "platform_admin": Role(PLATFORM, frozenset(
        _SUPPORT_AND_ADMIN | _FINANCE_AND_ADMIN | _MODERATION_AND_ADMIN
        | {COMPLIANCE_VERIFY, PLATFORM_FEE_SET, INTEGRATIONS_MANAGE, FLAGS_SET, AUDIT_READ, USERS_MANAGE,
           USERS_EXPORT, DATA_REQUESTS_CLOSE, AUTHORITY_ADMIN, AUTHORITY_APPROVE, TEAM_MANAGE, PRICING_MANAGE}),
        totp_always=True),
    "support": Role(PLATFORM, frozenset(_SUPPORT_AND_ADMIN), totp_always=True),
    "finance": Role(PLATFORM, frozenset(_FINANCE_AND_ADMIN), totp_always=True),
    "moderator": Role(PLATFORM, frozenset(_MODERATION_AND_ADMIN), totp_always=True),
    "authority_user": Role(AUTHORITY, frozenset({AUTHORITY_READ, AUTHORITY_REQUEST, AUTHORITY_RESIDENTS}),
                           totp_always=True),
}

ALL_PERMISSIONS = frozenset().union(*(r.permissions for r in ROLES.values()))
# Roles an owner may grant within their own operator (platform_admin may grant any role).
OPERATOR_GRANTABLE = ("warden", "staff")


def roles_with(permission: str) -> tuple[str, ...]:
    return tuple(name for name, role in ROLES.items() if permission in role.permissions)


def scopes_of(permission: str) -> frozenset[str]:
    return frozenset(ROLES[name].scope for name in roles_with(permission))


def is_privileged(role: str) -> bool:
    """TOTP always, 30-minute idle timeout, sessions end when the grant is revoked."""
    return ROLES[role].totp_always


def roles_in_scope(scope: str) -> tuple[str, ...]:
    return tuple(name for name, role in ROLES.items() if role.scope == scope)
