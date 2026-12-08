"""Quick replies on a request to book (docs/adr/0017, "Owner replies anywhere").

The owner's `booking.requested` message carries an Accept and a Decline button: WhatsApp quick-reply buttons
(their payload is the signed token below) and, in the email, two links. Neither ever changes the booking
(Srini, 2026-12-08): accepting means choosing which bed to hold, and declining needs a reason, so both open the
console at that request, the Accept sheet or the decline reasons already open, after logging in if needed. Only
"Accept & hold" / "Decline" in the console act.

The token is HMAC-signed, so a forged button tap gets no link; it is a locator only (booking id + action). The
console link holds the booking id (console URLs use ids, like /owner/complaints/<id>), never a readable reference
or personal data; opening it needs an owner or warden login for that booking's operator (another operator: 404).
"""
import hashlib
import hmac
from uuid import UUID

from app.config import settings

ACTIONS = ("accept", "decline")


def quick_reply_token(booking_id: UUID | str, action: str) -> str:
    """Payload for a WhatsApp button: unguessable (HMAC), so a forged tap does nothing."""
    sig = hmac.new(settings.app_secret.encode(), f"bk:{booking_id}:{action}".encode(), hashlib.sha256).hexdigest()[:16]
    return f"bk:{booking_id}:{action}:{sig}"


def parse_quick_reply(payload: str) -> tuple[UUID, str] | None:
    """(booking id, action) of a genuine token, else None. Tokens in messages sent before 2026-12-08 have the same
    form: they now open the console too."""
    try:
        kind, booking_id, action, _sig = payload.split(":")
        if kind != "bk" or action not in ACTIONS:
            return None
        if not hmac.compare_digest(quick_reply_token(UUID(booking_id), action), payload):
            return None
        return UUID(booking_id), action
    except ValueError:
        return None


def console_link(booking_id: UUID | str, action: str) -> str:
    """The owner console at that request: `reply=accept` opens the Accept sheet, `reply=decline` the decline
    reasons. Nothing happens until the owner confirms there."""
    if action not in ACTIONS:
        raise ValueError(action)
    return f"{settings.web_base_url.rstrip('/')}/owner/requests?booking={UUID(str(booking_id))}&reply={action}"


def request_console_link(booking_id: UUID | str) -> str:
    """The console (or the app, from a push) at that request, no sheet open. Opening it never acts."""
    return f"{settings.web_base_url.rstrip('/')}/owner/requests?booking={UUID(str(booking_id))}"


def email_actions(language: str, payloads: list[str]) -> list[tuple[str, str]]:
    """The email's buttons for a message's quick-reply payloads: (label, console link), Accept first."""
    from app.notifications.catalog import QUICK_REPLY_LABELS

    labels = QUICK_REPLY_LABELS.get(language, QUICK_REPLY_LABELS["en"])
    out = []
    for payload in payloads:
        parsed = parse_quick_reply(payload)
        if parsed:
            out.append((labels[parsed[1]], console_link(*parsed)))
    return out
