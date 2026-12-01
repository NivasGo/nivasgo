"""Tiny intent parser for owner/warden WhatsApp messages (Telugu, English, Tenglish).
Keyword-based on purpose: predictable, testable, zero cost. An LLM/voice layer can sit in
front of this later and simply map free text onto the same intents."""
import re
import unicodedata

INTENTS: dict[str, set[str]] = {
    "vacancy": {"vacancy", "vacant", "available", "beds", "free", "khali", "khaali", "kaali", "ఖాళీ", "ఖాళీలు"},
    "confirm": {"yes", "y", "ok", "confirm", "correct", "avunu", "avnu", "అవును", "సరే"},
    "dues":    {"dues", "due", "pending", "rent", "baaki", "baki", "bakayi", "బాకీ", "బకాయి", "బకాయిలు"},
    "help":    {"help", "menu", "hi", "hello", "sahayam", "సహాయం", "నమస్తే", "namaste"},
}


def normalize(text: str) -> str:
    """Lowercase and drop punctuation/symbols/emoji. NOTE: a naive [^\\w\\s] regex would
    delete Telugu vowel signs (they are combining marks, not 'word' characters) and break
    words like ఖాళీ apart, so we filter by Unicode category instead."""
    text = unicodedata.normalize("NFC", text).strip().lower()
    cleaned = "".join(" " if unicodedata.category(ch)[0] in "PSZ" else ch for ch in text)
    return re.sub(r"\s+", " ", cleaned).strip()


def parse_intent(text: str) -> str:
    words = set(normalize(text).split())
    for intent, keywords in INTENTS.items():
        if words & keywords:
            return intent
    return "unknown"
