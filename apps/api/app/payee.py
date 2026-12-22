"""Who receives the money: the one place the payee's name is decided (payee transparency).

The payee is the operator's legal name, else its name: the same name receipts and rent messages carry
(ledger_documents.seller_legal_name is coalesce(legal_name, name)). Public by design: a payer sees who they pay.
"""
from uuid import UUID

import psycopg

PAYEE_SQL = "coalesce(o.legal_name, o.name)"  # for queries that already join operators as o
DESCRIPTION_MAX = 255  # Razorpay's limit for an order/checkout description


def payee_name(conn: psycopg.Connection, property_id: UUID) -> str:
    row = conn.execute(
        f"SELECT {PAYEE_SQL} AS payee FROM properties p JOIN operators o ON o.id = p.operator_id WHERE p.id = %s",
        (property_id,)).fetchone()
    return row["payee"]


def order_description(label: str, property_name: str, payee: str) -> str:
    """e.g. "Booking amount · Sri Sai PG · paid to Sri Sai Hostels"; the payee is kept, the property name trimmed."""
    tail = f" · paid to {payee}"[:DESCRIPTION_MAX]
    head = f"{label} · {property_name}"[: max(0, DESCRIPTION_MAX - len(tail))]
    return head + tail
