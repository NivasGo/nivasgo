"""The languages a person can choose (users.language, residents.language, message templates): English, Telugu, Hindi.
Hindi is a draft until reviewed (packages/i18n/REVIEW-hi.md). A message with no Hindi template is sent in English
(app/notifications/service.py). PDFs (register, rent roll, receipts) are still English / Telugu only."""
from typing import Literal

Language = Literal["en", "te", "hi"]
LANGUAGES = ("en", "te", "hi")


def message_language(value: str | None) -> str:
    """A stored language as the language to message in: itself when known, else English."""
    return value if value in LANGUAGES else "en"
