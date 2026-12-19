"""Logging with a redaction filter. Rule: no OTP codes, tokens, TOTP secrets, passwords or personal data
(phone numbers, emails, Aadhaar-like numbers) in logs. Code must not pass them to loggers in the first
place; this filter is the safety net, on every handler (so records from child loggers are scrubbed too)
and on exception tracebacks. App logs are kept 30 days (CloudWatch retention, infra/terraform)."""
import logging
import re

_PATTERNS = [
    # JWTs (three base64url segments starting with eyJ)
    (re.compile(r"eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}"), "[REDACTED_JWT]"),
    (re.compile(r"(?i)\b(bearer)\s+[A-Za-z0-9._~+/=-]{8,}"), r"\1 [REDACTED]"),
    # key=value / "key": "value" for secret-ish keys
    (re.compile(r'(?i)\b(otp|code|token|refresh_token|access_token|secret|totp|\w*password|recovery_code)'
                r'(["\']?\s*[:=]\s*["\']?)([^"\'\s&,}]+)'), r"\1\2[REDACTED]"),
    # argon2 password hashes
    (re.compile(r"\$argon2(?:id|i|d)\$\S+"), "[REDACTED_HASH]"),
    # otpauth:// URIs carry the TOTP secret
    (re.compile(r"otpauth://\S+"), "otpauth://[REDACTED]"),
    # Pay-link and invite-link tokens travel in the URL path (/v1/pay/<token>, /v1/invite-links/<token>, /i/<token>):
    # access logs must not keep them
    (re.compile(r"(/(?:pay|invite-links|i)/)[A-Za-z0-9_-]{8,}"), r"\1[REDACTED]"),
    # Push tokens identify a phone (FCM: "<id>:APA91b..."; Expo's older form too)
    (re.compile(r"Expo(?:nent)?PushToken\[[^\]]*\]"), "[REDACTED_PUSH_TOKEN]"),
    (re.compile(r"[A-Za-z0-9_-]{6,}:[A-Za-z0-9_-]{60,}"), "[REDACTED_PUSH_TOKEN]"),
    # Email addresses
    (re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}"), "[REDACTED_EMAIL]"),
    # Indian mobile numbers: +91 / 91 / 0 prefix optional, 10 digits starting 6-9
    (re.compile(r"(?<![\w-])(?:\+?91[ -]?|0)?[6-9]\d{4}[ -]?\d{5}(?![\w-])"), "[REDACTED_PHONE]"),
    # Aadhaar-like: 12 digits, optionally grouped 4-4-4 (after phones: "91" + a mobile is a phone)
    (re.compile(r"(?<![\w-])\d{4}[ -]?\d{4}[ -]?\d{4}(?![\w-])"), "[REDACTED_ID]"),
]


def redact(text: str) -> str:
    for pattern, repl in _PATTERNS:
        text = pattern.sub(repl, text)
    return text


class RedactingFilter(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        try:
            message = record.getMessage()
        except Exception:  # noqa: BLE001
            return True
        cleaned = redact(message)
        if cleaned != message:
            record.msg, record.args = cleaned, None
        if record.exc_info:  # tracebacks carry values too (e.g. a failing INSERT's parameters)
            record.exc_text = redact(logging.Formatter().formatException(record.exc_info))
            record.exc_info = None
        elif record.exc_text:
            record.exc_text = redact(record.exc_text)
        return True


_configured = False


def configure_logging(level: int = logging.INFO) -> None:
    global _configured
    if _configured:
        return
    logging.basicConfig(level=level, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    flt = RedactingFilter()
    # Logger filters see only records made on that logger; handler filters see everything that is written.
    for name in ("", "uvicorn", "uvicorn.error", "uvicorn.access", "app", "jobs", "psycopg", "httpx"):
        logger = logging.getLogger(name)
        logger.addFilter(flt)
        for handler in logger.handlers:
            handler.addFilter(flt)
    _configured = True
