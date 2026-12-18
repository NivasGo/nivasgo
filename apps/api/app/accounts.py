"""Accounts (docs/adr/0022, 0036): email is the identity. One account per email (verified or not); the mobile
is a contact, and a number proven by a code (phone_verified_at) belongs to one account only. Log in with email +
password (app/security/passwords.py); mobile login (code, or mobile + password) only while MOBILE_LOGIN_ENABLED.

Every way in (log in, sign up, guest request, finish creating an account) ends here, so there is one
code path for creating a user, attaching contact details and starting a session:

- `find_user`: the account for a *verified* phone, or for an email (one account per address).
- `sign_up`: a tenant account from the email sign-up form (password, unverified email + mobile), or, for an
  email that already has an account, a "You already have an account" email and nothing else.
- `require_verified_email` / `resend_verify_link`: the email gate on requests and publishing, and its Resend link.
- `create_account`: a tenant account for a verified phone (terms accepted), optionally with an email.
- `fill_profile`: a name and email for an existing account, never overwriting what it already has.
- `offer_email`: saves an unverified email (or a pending change) and sends a code + link to it.
- `confirm_email` / `change_phone`: after a code (or link) to the new address. A change (not a first
  email) ends every other session, tells the old address and is audited.
- `offer_signup_email`: like offer_email, but an address another account already verified gets a
  "you already have an account" email instead (never shown on screen).
- `set_password`: set or change a password (policy checked); other sessions end, the person is told.
- `start_password_reset` / `use_password_reset`: "Forgot password?" links by email (single use, 30 minutes).
- `start_phone_reset` / `use_phone_reset`: "Forgot password" on the Mobile tab: a code to the mobile.
- `issue_ticket` / `peek_ticket` / `use_ticket`: "Finish creating your account" after a verified mobile
  code for a number that has no account yet.
"""
import hashlib
import secrets
from dataclasses import dataclass
from datetime import datetime
from uuid import UUID

import psycopg

from app.auth import audit
from app.config import settings
from app.devices import tell_account
from app.errors import ApiError
from app.notifications import notify
from app.security import otp, passwords, ratelimit
from app.security.events import security_event
from app.security.otp import Identifier
from app.security.tokens import revoke_user_sessions

TICKET_TTL_SECONDS = 15 * 60


def find_user(conn: psycopg.Connection, ident: Identifier) -> dict | None:
    # A typed (unverified) mobile never logs anyone in; an email is unique across accounts (migration 081).
    where = "phone = %s AND phone_verified_at IS NOT NULL" if ident.kind == "phone" else "email = %s"
    return conn.execute(f"""SELECT id, phone, name, email, email_verified_at, language, active, terms_accepted_at
                            FROM users WHERE {where}""", (ident.value,)).fetchone()  # noqa: S608


def create_account(conn: psycopg.Connection, *, phone: str, name: str | None, language: str,
                   verified_email: str | None = None, via: str) -> dict:
    """A tenant account for a phone that has just been verified. The caller has the terms accepted."""
    if verified_email:
        _release_unverified(conn, verified_email)
    user = conn.execute(
        """INSERT INTO users (phone, phone_verified_at, name, language, email, email_verified_at, terms_version,
                              terms_accepted_at, privacy_version, privacy_accepted_at)
           VALUES (%s, now(), %s, %s, %s, CASE WHEN %s THEN now() END, %s, now(), %s, now())
           RETURNING id, phone, name, email, email_verified_at, language, active, terms_accepted_at""",
        (phone, name, language, verified_email, verified_email is not None, settings.terms_version,
         settings.privacy_notice_version)).fetchone()
    conn.execute("INSERT INTO role_grants (user_id, role) VALUES (%s, 'tenant')", (user["id"],))
    audit(conn, user["id"], "account.created", "user", str(user["id"]),
          {"via": via, "terms_version": settings.terms_version, "privacy_version": settings.privacy_notice_version,
           "email_verified": verified_email is not None})
    return user


def fill_profile(conn: psycopg.Connection, user: dict, *, name: str | None, email: str | None, ip: str,
                 password: str | None = None) -> None:
    """Details typed on a sign-up, guest or finish form for an account that may already exist: a name only
    if it has none; a password only if it has none (the mobile code was just verified); an email only if it
    has no verified one (code + link). Replacing a verified email happens on the Account page only."""
    if name and not user["name"]:
        conn.execute("UPDATE users SET name = %s WHERE id = %s", (name, user["id"]))
    if password and not conn.execute("SELECT password_hash FROM users WHERE id = %s",
                                     (user["id"],)).fetchone()["password_hash"]:
        set_password(conn, user["id"], password, via="signup", session_id=None, email_hint=email)
    if email:
        try:
            offer_signup_email(conn, user["id"], email, ip)
        except ApiError as e:  # too many codes to that inbox: the login or request still goes ahead
            if e.code != "rate_limited":
                raise


def keep_official_email(conn: psycopg.Connection, user_id: UUID, email: str) -> None:
    """An authority officer's verified government email is how they were vetted (docs/adr/0023), so they cannot
    move their account to an address outside AUTHORITY_EMAIL_DOMAINS; a NivasGo admin changes it with them."""
    from app.authority import is_government_email  # local: authority imports more than accounts needs

    officer = conn.execute("""SELECT 1 FROM role_grants WHERE user_id = %s AND role = 'authority_user'
                              AND revoked_at IS NULL""", (user_id,)).fetchone()
    if officer and not is_government_email(email):
        raise ApiError(409, "authority_email_required")


def offer_email(conn: psycopg.Connection, user_id: UUID, email: str, ip: str,
                session_id: UUID | None = None, *, first_only: bool = False) -> None:
    """Add an email to an account. With no verified email yet, it is saved unverified (so messages can say
    where the link went) and a code + link is sent to it. With a verified one, it stays as it is until the
    new address is verified (a change: the old address is then told). With `first_only`, an account that
    already has a verified email is left alone (callers that have not re-authenticated the session)."""
    email = email.strip().lower()
    u = conn.execute("SELECT email, email_verified_at, language FROM users WHERE id = %s", (user_id,)).fetchone()
    if u["email_verified_at"] and (u["email"] == email or first_only):
        return
    holder = conn.execute("SELECT id, language FROM users WHERE email = %s AND id <> %s", (email, user_id)).fetchone()
    if holder:  # one account per email: that inbox hears "You already have an account"; nothing is attached
        tell_existing_account(conn, holder, email)
        return
    keep_official_email(conn, user_id, email)
    if not u["email_verified_at"]:
        conn.execute("UPDATE users SET email = %s WHERE id = %s", (email, user_id))
    otp.request_code(conn, Identifier("email", email), ip, u["language"], purpose="contact", user_id=user_id,
                     session_id=session_id)


def offer_signup_email(conn: psycopg.Connection, user_id: UUID, email: str, ip: str) -> None:
    """An email typed on a sign-up, guest or finish form. If another account already verified it, that
    inbox gets "You already have an account. Log in or reset your password" and nothing is attached; the
    screen says "Check your email" either way, so it never reveals the account."""
    offer_email(conn, user_id, email, ip, first_only=True)  # another account's address: "you already have one"


def tell_existing_account(conn: psycopg.Connection, holder: dict, email: str) -> None:
    """"You already have an account. Log in or reset your password" to the inbox of the account that holds `email`.
    At most 3 per 15 minutes per inbox, and never a 429: the caller's answer must not change."""
    max_mails, window = settings.otp_request_per_phone
    if ratelimit.count(conn, "account_exists_email", email, window) >= max_mails:
        return
    ratelimit.record(conn, "account_exists_email", email)
    notify(conn, event_key="account.exists", channels=["email_ses"], language=holder["language"],
           variables={"link": f"{settings.web_base_url}/forgot-password"}, to_email=email, user_id=holder["id"])


def _release_unverified(conn: psycopg.Connection, email: str, keep: UUID | None = None) -> None:
    """An address someone has just proved is theirs leaves any account that only typed it."""
    conn.execute("""UPDATE users SET email = NULL WHERE email = %s AND email_verified_at IS NULL
                    AND id IS DISTINCT FROM %s""", (email, keep))


def confirm_email(conn: psycopg.Connection, user_id: UUID, email: str, *, via: str,
                  keep_session: UUID | None) -> None:
    """The person proved control of `email` (code or link). It becomes the account's one verified email.
    Replacing a verified address ends every session but `keep_session` (the one that asked for the change)
    and tells the old address."""
    email = email.strip().lower()
    taken = conn.execute("SELECT 1 FROM users WHERE email = %s AND email_verified_at IS NOT NULL AND id <> %s",
                         (email, user_id)).fetchone()
    if taken:
        raise ApiError(409, "email_in_use")
    u = conn.execute("SELECT email, email_verified_at, language FROM users WHERE id = %s FOR UPDATE",
                     (user_id,)).fetchone()
    old = u["email"] if u["email_verified_at"] and u["email"] != email else None
    if u["email_verified_at"] and u["email"] == email:
        return
    keep_official_email(conn, user_id, email)  # also here: the role may have been given after the code was sent
    _release_unverified(conn, email, keep=user_id)
    conn.execute("UPDATE users SET email = %s, email_verified_at = now() WHERE id = %s", (email, user_id))
    ended = 0
    if old:
        ended = revoke_user_sessions(conn, user_id, "email_changed", except_session=keep_session)
        notify(conn, event_key="account.email_changed", channels=["email_ses"], language=u["language"],
               variables={}, to_email=old, user_id=user_id)
    audit(conn, user_id, "account.email_changed" if old else "account.email_verified", "user", str(user_id),
          {"via": via, "sessions_ended": ended})


def change_phone(conn: psycopg.Connection, user_id: UUID, phone: str, *, keep_session: UUID | None) -> None:
    """The person proved control of a new mobile number. Every session but `keep_session` ends; the old
    number is told; it is audited."""
    if conn.execute("SELECT 1 FROM users WHERE phone = %s AND phone_verified_at IS NOT NULL AND id <> %s",
                    (phone, user_id)).fetchone():
        raise ApiError(409, "phone_in_use")
    u = conn.execute("SELECT phone, phone_verified_at, language FROM users WHERE id = %s FOR UPDATE",
                     (user_id,)).fetchone()
    if u["phone"] == phone and u["phone_verified_at"]:
        return
    conn.execute("UPDATE users SET phone = %s, phone_verified_at = now() WHERE id = %s", (phone, user_id))
    ended = revoke_user_sessions(conn, user_id, "phone_changed", except_session=keep_session)
    notify(conn, event_key="account.phone_changed", channels=["sms_dlt", "whatsapp"], language=u["language"],
           variables={"last4": phone[-4:]}, to_phone=u["phone"], user_id=user_id)
    audit(conn, user_id, "account.phone_changed", "user", str(user_id), {"sessions_ended": ended})


def edit_contact_phone(conn: psycopg.Connection, user_id: UUID, phone: str) -> None:
    """While mobile login is off the mobile is only a contact number (sign-up takes it the same way): changing it is
    an edit, no SMS code. It is not verified, so it logs nobody in and claims nothing; proving it later needs the
    code. Told by email to a verified inbox, and audited (last 4 digits only)."""
    u = conn.execute("""SELECT phone, phone_verified_at, email, email_verified_at, language FROM users
                        WHERE id = %s FOR UPDATE""", (user_id,)).fetchone()
    if u["phone"] == phone:
        return
    conn.execute("UPDATE users SET phone = %s, phone_verified_at = NULL WHERE id = %s", (phone, user_id))
    if u["phone_verified_at"]:  # the old number was proven: it is told too (as for a change by code)
        notify(conn, event_key="account.phone_changed", channels=["sms_dlt", "whatsapp"], language=u["language"],
               variables={"last4": phone[-4:]}, to_phone=u["phone"], user_id=user_id)
    if u["email"] and u["email_verified_at"]:
        notify(conn, event_key="account.phone_changed", channels=["email_ses"], language=u["language"],
               variables={"last4": phone[-4:]}, to_email=u["email"], user_id=user_id)
    audit(conn, user_id, "account.phone_changed", "user", str(user_id), {"verified": False, "last4": phone[-4:]})


# --- sign-up by email (docs/adr/0036 §4-5) ----------------------------------------------------------

RESEND_LINK_PER_USER = (3, 15 * 60)


def sign_up(conn: psycopg.Connection, *, name: str, email: str, phone: str, password: str, language: str,
            business_name: str | None, ip: str) -> dict | None:
    """The sign-up form: a tenant account with an unverified email (a verify link goes to it) and the mobile as a
    contact (not verified, not for login). Returns the new user, or None when the email already has an account:
    that inbox gets "You already have an account" with a reset-password link and nothing changes. Both answers do
    the same work (policy check, one password hash) so timing does not tell them apart."""
    email = email.strip().lower()
    ratelimit.hit(conn, "signup_ip", ip, settings.otp_request_per_ip)
    ratelimit.hit(conn, "signup_email", email, settings.password_reset_per_email)
    passwords.check_policy(password, email=email, phone=phone, name=name)
    pw_hash = passwords.hash_password(password)
    user = None
    if not conn.execute("SELECT 1 FROM users WHERE email = %s", (email,)).fetchone():
        try:
            with conn.transaction():  # a parallel sign-up with the same email: answer as for an existing one
                user = conn.execute(
                    """INSERT INTO users (phone, name, language, email, password_hash, password_changed_at,
                                          signup_business_name, terms_version, terms_accepted_at, privacy_version,
                                          privacy_accepted_at)
                       VALUES (%s, %s, %s, %s, %s, now(), %s, %s, now(), %s, now())
                       RETURNING id, phone, name, email, email_verified_at, language, active, terms_accepted_at""",
                    (phone, name, language, email, pw_hash, business_name, settings.terms_version,
                     settings.privacy_notice_version)).fetchone()
        except psycopg.errors.UniqueViolation:
            user = None
    if user is None:
        owner = conn.execute("SELECT id, language FROM users WHERE email = %s", (email,)).fetchone()
        security_event("signup_existing_email", user_id=owner["id"] if owner else None, ip=ip)
        if owner:
            tell_existing_account(conn, owner, email)
        return None
    conn.execute("INSERT INTO role_grants (user_id, role) VALUES (%s, 'tenant')", (user["id"],))
    audit(conn, user["id"], "account.created", "user", str(user["id"]),
          {"via": "email_signup", "owner": business_name is not None, "terms_version": settings.terms_version,
           "privacy_version": settings.privacy_notice_version, "email_verified": False})
    otp.request_code(conn, Identifier("email", email), ip, language, purpose="contact", user_id=user["id"])
    return user


def require_verified_email(conn: psycopg.Connection, user_id: UUID) -> None:
    """403 email_not_verified until the account's email is verified (requests to owners, publishing a listing)."""
    row = conn.execute("SELECT email_verified_at IS NOT NULL AS ok FROM users WHERE id = %s", (user_id,)).fetchone()
    if not row or not row["ok"]:
        raise ApiError(403, "email_not_verified")


def resend_verify_link(conn: psycopg.Connection, user_id: UUID, ip: str, session_id: UUID | None) -> None:
    """"Resend link": a new code + link to the account's unverified email (the older ones stop working). Rate
    limited per account (3 per 15 minutes) and per inbox; nothing is sent when the email is already verified."""
    ratelimit.hit(conn, "verify_link_user", str(user_id), RESEND_LINK_PER_USER)
    u = conn.execute("SELECT email, email_verified_at, language FROM users WHERE id = %s", (user_id,)).fetchone()
    if not u or not u["email"] or u["email_verified_at"]:
        return
    otp.request_code(conn, Identifier("email", u["email"]), ip, u["language"], purpose="contact", user_id=user_id,
                     session_id=session_id)


# --- passwords -------------------------------------------------------------------------------------

def set_password(conn: psycopg.Connection, user_id: UUID, password: str, *, via: str,
                 session_id: UUID | None, email_hint: str | None = None) -> None:
    """Set or change the password (policy checked). Every other session ends (session_id: the one to keep,
    if any); the person is told (email/push, else SMS); the audit log records it (never the password)."""
    u = conn.execute("SELECT phone, name, email, email_verified_at, password_hash, language FROM users "
                     "WHERE id = %s FOR UPDATE", (user_id,)).fetchone()
    passwords.check_policy(password, email=email_hint or u["email"], phone=u["phone"], name=u["name"])
    had = u["password_hash"] is not None
    conn.execute("UPDATE users SET password_hash = %s, password_changed_at = now() WHERE id = %s",
                 (passwords.hash_password(password), user_id))
    conn.execute("UPDATE password_resets SET used_at = now() WHERE user_id = %s AND used_at IS NULL", (user_id,))
    ended = revoke_user_sessions(conn, user_id, "password_changed", except_session=session_id) if had else 0
    # Told every time but sign-up, a first password too (someone with an open session could set one): by
    # verified email and push; SMS only for an account with neither (devices.tell_account).
    if had or via == "reset":
        tell_account(conn, user_id, "account.password_changed")
    elif via != "signup":
        tell_account(conn, user_id, "account.password_set")
    audit(conn, user_id, "account.password_changed" if had else "account.password_set", "user", str(user_id),
          {"via": via, "sessions_ended": ended})


def login_with_password(conn: psycopg.Connection, ident: Identifier, password: str, ip: str) -> dict:
    """Mobile or email + password. A wrong number or email, a wrong password, no password set and the cool-down
    all give the same 401 "login_failed" after the same work (a dummy hash is checked when there is no account).
    Rate-limited per IP and per number/email; 5 failures for one start a 15-minute cool-down (no permanent
    lockout). For a verified email the account's owner is told by email; every cool-down is audited."""
    ratelimit.hit(conn, "password_login_ip", ip, settings.password_login_per_ip)
    value = ident.value.strip().lower() if ident.kind == "email" else ident.value
    ident = Identifier(ident.kind, value)
    ratelimit.hit(conn, f"password_login_{ident.kind}", value, settings.password_login_per_identifier)
    window = settings.password_cooldown_seconds
    bucket = f"password_fail_{ident.kind}"
    failures = ratelimit.count(conn, bucket, value, window)
    user = find_user(conn, ident)
    pw_hash = conn.execute("SELECT password_hash FROM users WHERE id = %s",
                           (user["id"],)).fetchone()["password_hash"] if user else None
    ok = passwords.verify(pw_hash, password)
    if ok and failures < settings.password_failures_before_cooldown:
        if passwords.needs_rehash(pw_hash):
            conn.execute("UPDATE users SET password_hash = %s WHERE id = %s",
                         (passwords.hash_password(password), user["id"]))
        return user
    if not ok:
        ratelimit.record(conn, bucket, value)
        if user and failures + 1 == settings.password_failures_before_cooldown:
            if ident.kind == "email" and user["email_verified_at"]:  # never to an address nobody proved
                notify(conn, event_key="account.login_cooldown", channels=["email_ses"], language=user["language"],
                       variables={"link": f"{settings.web_base_url}/forgot-password"}, to_email=value,
                       user_id=user["id"])
            audit(conn, user["id"], "auth.password_cooldown", "user", str(user["id"]), {"via": ident.kind})
    conn.commit()  # keep the failure count and the notice
    security_event("login_failed", user_id=user["id"] if user else None, identifier=value, ip=ip,
                   reason="cooldown" if ok else "wrong_password" if user else f"unknown_{ident.kind}",
                   failures=failures if ok else failures + 1)
    raise ApiError(401, "login_failed")


def _token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def start_password_reset(conn: psycopg.Connection, email: str, ip: str) -> None:
    """"Forgot password?". Always the same answer; a link goes only to the email of an account (verified or not:
    opening it proves the inbox, so it also verifies that address)."""
    email = email.strip().lower()
    ratelimit.hit(conn, "password_reset_ip", ip, settings.otp_request_per_ip)
    ratelimit.hit(conn, "password_reset_email", email, settings.password_reset_per_email)
    user = find_user(conn, Identifier("email", email))
    if not user or not user["active"]:
        return
    send_reset_link(conn, user["id"], email, user["language"])
    audit(conn, user["id"], "account.password_reset_requested", "user", str(user["id"]))


def send_reset_link(conn: psycopg.Connection, user_id: UUID, email: str, language: str | None) -> None:
    """A set/reset-password link (single use, 30 minutes) to `email`; any older link stops working."""
    token = secrets.token_urlsafe(32)
    conn.execute("UPDATE password_resets SET used_at = now() WHERE user_id = %s AND used_at IS NULL", (user_id,))
    conn.execute("""INSERT INTO password_resets (user_id, token_hash, expires_at, email)
                    VALUES (%s, %s, now() + make_interval(secs => %s), %s)""",
                 (user_id, _token_hash(token), settings.password_reset_ttl_seconds, email))
    notify(conn, event_key="account.password_reset", channels=["email_ses"], language=language,
           variables={"link": f"{settings.web_base_url}/reset-password?token={token}"}, to_email=email,
           user_id=user_id)


def claim_by_inbox(conn: psycopg.Connection, user_id: UUID, email: str, *, via: str) -> None:
    """A link proved `email` for an account that never verified it. Whoever signed up with that address may not be
    the inbox's owner (pre-registration hijack), so the inbox takes the account over as in a reset: the password
    is cleared, every session ends, the typed mobile stops counting as proven, and a set-password link goes to the
    inbox. The caller marks the email verified. Audited as account.claimed_by_inbox (no personal data)."""
    conn.execute("""UPDATE users SET password_hash = NULL, password_changed_at = now(), phone_verified_at = NULL,
                    email_verified_at = now() WHERE id = %s""", (user_id,))
    ended = revoke_user_sessions(conn, user_id, "claimed_by_inbox")
    lang = conn.execute("SELECT language FROM users WHERE id = %s", (user_id,)).fetchone()["language"]
    send_reset_link(conn, user_id, email, lang)
    audit(conn, user_id, "account.claimed_by_inbox", "user", str(user_id), {"via": via, "sessions_ended": ended})


def use_password_reset(conn: psycopg.Connection, token: str, password: str, ip: str) -> None:
    ratelimit.hit(conn, "otp_verify_ip", ip, settings.otp_verify_per_ip)
    row = conn.execute("""SELECT id, user_id, email FROM password_resets WHERE token_hash = %s AND used_at IS NULL
                          AND expires_at > now() FOR UPDATE""", (_token_hash(token),)).fetchone()
    if not row:
        conn.commit()
        raise ApiError(401, "link_invalid")
    set_password(conn, row["user_id"], password, via="reset", session_id=None)  # ends every session
    revoke_user_sessions(conn, row["user_id"], "password_reset")
    conn.execute("UPDATE password_resets SET used_at = now() WHERE id = %s", (row["id"],))
    # The link reached the inbox it was sent to: that address is verified, if it is still the account's.
    verified = conn.execute("""UPDATE users SET email_verified_at = now() WHERE id = %s AND email = %s
                               AND email_verified_at IS NULL RETURNING id""", (row["user_id"], row["email"])).fetchone()
    if verified:
        audit(conn, row["user_id"], "account.email_verified", "user", str(row["user_id"]), {"via": "reset_link"})


def start_phone_reset(conn: psycopg.Connection, phone: str, ip: str, language: str) -> None:
    """"Forgot password" on the Mobile tab. Always the same answer; a reset code goes only to the mobile of an
    active account (the person holding that phone is the only one who learns whether it has one)."""
    ratelimit.hit(conn, "password_reset_ip", ip, settings.otp_request_per_ip)
    user = find_user(conn, Identifier("phone", phone))
    if not user or not user["active"]:
        return
    otp.request_code(conn, Identifier("phone", phone), ip, user["language"] or language, purpose="reset",
                     user_id=user["id"])
    audit(conn, user["id"], "account.password_reset_requested", "user", str(user["id"]), {"via": "mobile"})


def use_phone_reset(conn: psycopg.Connection, phone: str, code: str, password: str, ip: str) -> dict:
    """A reset code + a new password. Wrong code (or no account) is the code's own 401. Every session ends;
    the person is told. Returns the user, so the caller can log them in."""
    user = find_user(conn, Identifier("phone", phone))
    if not user or not user["active"]:
        ratelimit.hit(conn, "otp_verify_ip", ip, settings.otp_verify_per_ip)
        conn.commit()
        raise ApiError(401, "otp_invalid")
    passwords.check_policy(password, email=user.get("email"), phone=phone, name=user.get("name"))
    otp.verify_code(conn, Identifier("phone", phone), code, ip, purpose="reset", user_id=user["id"])
    set_password(conn, user["id"], password, via="reset", session_id=None)
    revoke_user_sessions(conn, user["id"], "password_reset")
    # A reset also clears the cool-down: the person just proved the phone.
    ratelimit.clear(conn, "password_fail_phone", phone)
    return user


PASSWORD_PROMPT_DAYS = 7


def dismiss_password_prompt(conn: psycopg.Connection, user_id: UUID) -> None:
    conn.execute("UPDATE users SET password_prompt_dismissed_at = now() WHERE id = %s", (user_id,))


# --- "Finish creating your account" ---------------------------------------------------------------

@dataclass(frozen=True)
class Ticket:
    id: UUID
    ident: Identifier
    expires_at: datetime


def _ticket_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def issue_ticket(conn: psycopg.Connection, phone: str) -> tuple[str, datetime]:
    token = secrets.token_urlsafe(32)
    row = conn.execute(
        """INSERT INTO signup_tickets (token_hash, phone, expires_at)
           VALUES (%s, %s, now() + make_interval(secs => %s)) RETURNING expires_at""",
        (_ticket_hash(token), phone, TICKET_TTL_SECONDS)).fetchone()
    return token, row["expires_at"]


def peek_ticket(conn: psycopg.Connection, token: str) -> Ticket:
    row = conn.execute("""SELECT id, phone, expires_at FROM signup_tickets
                          WHERE token_hash = %s AND used_at IS NULL AND expires_at > now() FOR UPDATE""",
                       (_ticket_hash(token),)).fetchone()
    if not row:
        raise ApiError(401, "signup_expired")
    return Ticket(row["id"], Identifier("phone", row["phone"]), row["expires_at"])


def use_ticket(conn: psycopg.Connection, ticket: Ticket) -> None:
    conn.execute("UPDATE signup_tickets SET used_at = now() WHERE id = %s", (ticket.id,))
