"""Reply copy in Telugu and English. Copy lives here, not in handlers, so a native
speaker can review/adjust wording without touching logic."""
from app.money import rupees

T = {
    "te": {
        "vacancy_header": "{name}: {n} బెడ్లు ఖాళీగా ఉన్నాయి.",
        "vacancy_room": "గది {room}: {n} ఖాళీ ({sharing} షేరింగ్, {rent})",
        "vacancy_none": "{name}: ప్రస్తుతం ఖాళీలు లేవు.",
        "vacancy_ask": "ఇది సరైనదేనా? సరైతే 'అవును' అని పంపండి.",
        "confirmed": "ధన్యవాదాలు! {count} హాస్టల్ ఖాళీల వివరాలు నిర్ధారించబడ్డాయి.",
        "dues_header": "బకాయిలు:",
        "dues_line": "గది {room}{bed} – {name}: {amount}",
        "dues_none": "బకాయిలు ఏమీ లేవు.",
        "help": "ఈ పదాలు పంపండి:\n• ఖాళీ – ఖాళీ బెడ్లు\n• బకాయి – రావలసిన అద్దెలు\n• అవును – ఖాళీలు నిర్ధారించడానికి",
        "staff_denied": "క్షమించండి, ఈ సమాచారం యజమాని లేదా వార్డెన్‌కు మాత్రమే.",
        "booking_accepted": "అంగీకరించారు. గది {room} బెడ్ {bed} {hours} గంటలు ఉంచబడింది; బుకింగ్ మొత్తం చెల్లించమని అడిగాము.",
        "booking_declined": "తిరస్కరించారు. కారణం పంపాము: {reason}.",
        "booking_not_open": "ఈ అభ్యర్థన ఇప్పటికే పూర్తయింది లేదా గడువు ముగిసింది.",
        "booking_no_bed": "ఈ గది రకంలో ఖాళీ బెడ్ లేదు. NivasGo యాప్‌లో వేరే బెడ్ ఎంచుకోండి లేదా తిరస్కరించండి.",
    },
    "en": {
        "vacancy_header": "{name}: {n} beds available.",
        "vacancy_room": "Room {room}: {n} available ({sharing}-sharing, {rent})",
        "vacancy_none": "{name}: no beds available right now.",
        "vacancy_ask": "Is this correct? Reply 'yes' to confirm.",
        "confirmed": "Thanks! Available beds confirmed for {count} hostel(s).",
        "dues_header": "Pending rent:",
        "dues_line": "Room {room}{bed} – {name}: {amount}",
        "dues_none": "No pending rent.",
        "help": "Send:\n• vacancy – available beds\n• rent – pending rent\n• yes – confirm available beds",
        "staff_denied": "Sorry, this is only for the owner or warden.",
        "booking_accepted": ("Accepted. Room {room} bed {bed} is held for {hours} hours; "
                             "we asked for the booking amount."),
        "booking_declined": "Declined. We sent the reason: {reason}.",
        "booking_not_open": "This request is already answered or has expired.",
        "booking_no_bed": "No bed of this room type is available. Choose another bed or decline in the NivasGo app.",
    },
}

UNREGISTERED = ("ఈ నంబర్ నమోదు కాలేదు. / This number is not registered. "
                "Please contact support to onboard your hostel.")


def t(lang: str, key: str, **kw) -> str:
    return T.get(lang, T["en"])[key].format(**kw)


def fmt_rent(paise: int) -> str:
    return rupees(paise)
