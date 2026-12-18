"""Dates in messages, in the reader's language: the web's formatDate / formatDateTime (packages/i18n, Intl en-IN,
te-IN and hi-IN) in Python, so an email or SMS reads like the screen. Telugu and Hindi never get English day or month
names; the time stays "6:00 PM" in all three, as on the web. Always IST.

notify() formats any date or datetime variable with these, in the message's language (app/notifications/service.py),
so callers pass the date itself, never a formatted string.
"""
from datetime import date, datetime
from zoneinfo import ZoneInfo

IST = ZoneInfo("Asia/Kolkata")

DAYS_EN = ("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")
MONTHS_SHORT_EN = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")
MONTHS_EN = ("January", "February", "March", "April", "May", "June", "July", "August", "September", "October",
             "November", "December")
DAYS_TE = ("సోమ", "మంగళ", "బుధ", "గురు", "శుక్ర", "శని", "ఆది")
MONTHS_SHORT_TE = ("జన", "ఫిబ్ర", "మార్చి", "ఏప్రి", "మే", "జూన్", "జులై", "ఆగ", "సెప్టెం", "అక్టో", "నవం", "డిసెం")
MONTHS_TE = ("జనవరి", "ఫిబ్రవరి", "మార్చి", "ఏప్రిల్", "మే", "జూన్", "జులై", "ఆగస్టు", "సెప్టెంబర్", "అక్టోబర్",
             "నవంబర్", "డిసెంబర్")
DAYS_HI = ("सोम", "मंगल", "बुध", "गुरु", "शुक्र", "शनि", "रवि")
MONTHS_SHORT_HI = ("जन॰", "फ़र॰", "मार्च", "अप्रैल", "मई", "जून", "जुल॰", "अग॰", "सित॰", "अक्टू॰", "नव॰", "दिस॰")
MONTHS_HI = ("जनवरी", "फ़रवरी", "मार्च", "अप्रैल", "मई", "जून", "जुलाई", "अगस्त", "सितंबर", "अक्टूबर", "नवंबर",
             "दिसंबर")


def day(d: date, language: str) -> str:
    """"Fri, 1 Jan" / "1 జన, శుక్ర"."""
    if isinstance(d, datetime):
        d = d.astimezone(IST).date()
    if language == "te":
        return f"{d.day} {MONTHS_SHORT_TE[d.month - 1]}, {DAYS_TE[d.weekday()]}"
    if language == "hi":
        return f"{DAYS_HI[d.weekday()]}, {d.day} {MONTHS_SHORT_HI[d.month - 1]}"
    return f"{DAYS_EN[d.weekday()]}, {d.day} {MONTHS_SHORT_EN[d.month - 1]}"


def clock(dt: datetime) -> str:
    """"6:00 PM" in IST (both languages, as on the web)."""
    t = dt.astimezone(IST)
    return f"{t.hour % 12 or 12}:{t.minute:02d} {'PM' if t.hour >= 12 else 'AM'}"


def when(dt: datetime, language: str) -> str:
    """"Fri, 1 Jan, 6:00 PM" / "1 జన, శుక్ర, 6:00 PM"."""
    return f"{day(dt, language)}, {clock(dt)}"


def month(d: date, language: str) -> str:
    """"January 2027" / "జనవరి 2027"."""
    names = {"te": MONTHS_TE, "hi": MONTHS_HI}.get(language, MONTHS_EN)
    return f"{names[d.month - 1]} {d.year}"


def full_day(d: date, language: str) -> str:
    """"1 Jan 2027" / "1 జన 2027" (a receipt's date paid)."""
    if isinstance(d, datetime):
        d = d.astimezone(IST).date()
    names = {"te": MONTHS_SHORT_TE, "hi": MONTHS_SHORT_HI}.get(language, MONTHS_SHORT_EN)
    return f"{d.day} {names[d.month - 1]} {d.year}"


def localize(value, language: str):
    """A message variable as text in `language`: a datetime as day + time, a date as the day; anything else as is."""
    if isinstance(value, datetime):
        return when(value, language)
    if isinstance(value, date):
        return day(value, language)
    return value
