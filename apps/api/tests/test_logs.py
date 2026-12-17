"""Phase 11: no personal data or secrets in logs. The code must not log them (end-to-end check on a real
flow), and the scrubber on every handler is the safety net (unit checks), tracebacks included."""
import logging
import re
import sys

import pytest

from app.logging_setup import RedactingFilter, redact
from tests.test_bookings import booking_body, pg  # noqa: F401  (fixture)

# The SMS ways in are tested with mobile login on (MOBILE_LOGIN_ENABLED, docs/adr/0036 §2); off is tested in
# tests/test_email_signup.py.
pytestmark = pytest.mark.usefixtures("mobile_login_on")

PII = {
    "phone +91": "+919000443210",
    "phone spaced": "+91 90004 43210",
    "phone 91": "919000443210",
    "phone bare": "9000443210",
    "phone 0": "09000443210",
    "email": "priya.reddy+pg@example.co.in",
    "aadhaar": "2345 6789 0123",
    "aadhaar dashed": "2345-6789-0123",
    "aadhaar run": "234567890123",
    "jwt": "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTYifQ.c2lnbmF0dXJlLWhlcmU",
    "push token": "ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]",
    "bearer": "Bearer abcdefghijklmnop.qrstuvwx",
    "otp": "code=482913",
    "password": '"password": "hunter2-long"',
    "argon2": "$argon2id$v=19$m=65536,t=3,p=4$c2FsdHNhbHQ$aGFzaGhhc2g",
    "totp uri": "otpauth://totp/NivasGo:x?secret=JBSWY3DPEHPK3PXP",
}

# Ordinary values that must survive (logs stay useful).
KEEP = ["a3f1c2d4-5b6e-4f70-8a9b-0c1d2e3f4a5b", "amount_paise=450000", "2026-12-02T10:00:00+05:30",
        "REQ-1042", "status=200", "took 1385 ms", "bed 101-B", "port 8000"]


@pytest.mark.parametrize("name", list(PII))
def test_scrubber_removes_personal_data_and_secrets(name):
    value = PII[name]
    text = f"something happened near {value} today"
    cleaned = redact(text)
    secret = value.split("=")[-1].split(": ")[-1].strip('"')
    assert secret not in cleaned, (name, cleaned)
    assert "REDACTED" in cleaned


def test_scrubber_keeps_ordinary_values():
    for value in KEEP:
        assert redact(f"x {value} y") == f"x {value} y", value


def test_tracebacks_are_scrubbed_too():
    flt = RedactingFilter()
    try:
        raise ValueError("duplicate key for phone +919000443210 email a.b@example.com")
    except ValueError:
        record = logging.LogRecord("app", logging.ERROR, __file__, 1, "insert failed", None, sys.exc_info())
    flt.filter(record)
    out = logging.Formatter().format(record)
    assert "9000443210" not in out and "a.b@example.com" not in out
    assert "insert failed" in out and "[REDACTED_PHONE]" in out


# Phone and Aadhaar-like numbers must not sit inside a longer hex/UUID run: a random UUID such as
# "...-24406088-9577-..." once matched the Aadhaar pattern and failed CI.
NOT_HEX = r"(?<![0-9A-Fa-f-])", r"(?![0-9A-Fa-f-])"
PATTERNS = [re.compile(p) for p in (
    NOT_HEX[0] + r"[6-9]\d{9}" + NOT_HEX[1], r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}",
    NOT_HEX[0] + r"\d{4}[ -]?\d{4}[ -]?\d{4}" + NOT_HEX[1],
    r"eyJ[A-Za-z0-9_-]{5,}\.", r"ExponentPushToken\[",
)]


def test_a_real_flow_logs_no_personal_data(client, db, world, pg, caplog):  # noqa: F811
    """Sign-up by code, a request to book, the owner's answer: the raw log records (before any scrubbing)
    hold no phone, email, Aadhaar-like number or token."""
    caplog.set_level(logging.DEBUG)
    phone = "+919000917701"
    client.post("/v1/auth/otp/request", json={"phone": phone, "language": "en"})
    t = pg["tenant"]
    b = client.post("/v1/bookings", headers=t["h"], json=booking_body(pg)).json()
    client.post(f"/v1/owner/bookings/{b['id']}/decline", headers=world["owner"]["h"], json={"reason": "Full now"})
    client.get("/v1/me", headers=t["h"])
    raw = "\n".join(r.getMessage() for r in caplog.records)
    assert caplog.records, "expected some log lines from the flow"
    for pattern in PATTERNS:
        assert not pattern.search(raw), (pattern.pattern, pattern.search(raw))


def test_pay_link_tokens_are_scrubbed_from_access_logs():
    line = '172.18.0.1:5000 - "GET /v1/pay/Zx9_kQ2mW7vLp4Rt8sYb1Nc6/receipt.pdf HTTP/1.1" 200 OK'
    cleaned = redact(line)
    assert "Zx9_kQ2mW7vLp4Rt8sYb1Nc6" not in cleaned and "/v1/pay/[REDACTED]/receipt.pdf" in cleaned


def test_every_api_response_says_no_referrer(client):
    # Pay links carry their token in the path; refusals and errors carry the header too.
    for path in ("/health", "/v1/pay/Zx9_kQ2mW7vLp4Rt8sYb1Nc6", "/v1/pay/Zx9_kQ2mW7vLp4Rt8sYb1Nc6/upi", "/v1/me"):
        r = client.get(path)
        assert r.headers.get_list("referrer-policy") == ["no-referrer"], (path, r.status_code)


def test_the_patterns_ignore_uuids_but_still_catch_numbers():
    """The flake guard must not blind the check: real numbers in a log line are still caught."""
    aadhaar, phone = PATTERNS[2], PATTERNS[0]
    assert not aadhaar.search("booking 7c1e9a2b-24406088-9577-4f1a-8c2d accepted")
    assert aadhaar.search("id 2440 6088 9577 seen") and aadhaar.search("id=244060889577")
    assert phone.search("sent to 9000917701") and not phone.search("ref a9000917701b")
