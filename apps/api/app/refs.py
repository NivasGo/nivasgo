"""Readable references (migration 034): what a person reads, quotes on the phone or types into support.

Records that people talk about carry a stored reference made by the database (`ref` columns): BK- bookings,
VS- visits, PY- payment orders, RF- refunds, MI- move-ins. Six characters from an alphabet without 0, O, 1
and I. A reference names a record and never opens or pays anything.

Things that are only ever quoted back to us (an authority export on a PDF watermark, a quarantined upload in
an admin email) get a reference derived from their id, recorded in the audit log so it can be traced.
"""
import re
from uuid import UUID

ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"
STORED = re.compile(r"^(BK|VS|PY|RF|MI)-[2-9A-HJ-NP-Z]{6}$")


def from_uuid(prefix: str, value: UUID) -> str:
    """A stable readable reference for an id that has no stored one: 30 bits of the id, 6 characters."""
    n = value.int >> 98  # the top 30 bits
    chars = "".join(ALPHABET[(n >> shift) & 31] for shift in range(25, -1, -5))
    return f"{prefix}-{chars}"
