"""Logging with a redaction filter. Rule: OTP codes, tokens and TOTP secrets are never logged.
Code must not pass them to loggers in the first place; this filter is the safety net."""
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
        return True


_configured = False


def configure_logging(level: int = logging.INFO) -> None:
    global _configured
    if _configured:
        return
    logging.basicConfig(level=level, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    flt = RedactingFilter()
    for name in ("", "uvicorn", "uvicorn.error", "uvicorn.access", "app", "jobs"):
        logger = logging.getLogger(name)
        logger.addFilter(flt)
        for handler in logger.handlers:
            handler.addFilter(flt)
    _configured = True
