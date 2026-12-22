from datetime import date, datetime, timedelta
from typing import Literal
from uuid import UUID
from zoneinfo import ZoneInfo

import psycopg
from fastapi import APIRouter, Depends
from fastapi.responses import Response
from pydantic import BaseModel, Field

from app import consent, payments, pdf, rent, requests
from app.auth import CurrentUser, audit, load_stay, require
from app.config import settings
from app.db import get_conn
from app.errors import ApiError
from app.languages import LANGUAGES, Language
from app.uploads import attach_check

router = APIRouter(tags=["stays"])
IST = ZoneInfo("Asia/Kolkata")


def today_ist() -> date:
    return datetime.now(IST).date()


class ResidentIn(BaseModel):
    full_name: str = Field(min_length=2)
    phone: str = Field(pattern=r"^\+91[6-9]\d{9}$")
    gender: Literal["female", "male", "other"]
    id_type: Literal["aadhaar", "passport", "voter_id", "driving_licence", "pan"]
    id_masked: str = Field(description="Masked ID only, e.g. XXXX-XXXX-1234")
    id_reference: str | None = None
    permanent_address: str
    occupation: str | None = None
    employer_or_institute: str | None = None
    emergency_contact_name: str
    emergency_contact_phone: str
    consent_given: bool = Field(
        default=False, description="Consent is recorded now: with a verified code (consent_challenge_id) or on paper "
                                   "(consent_upload_id). False: consent stays pending and the resident gives it on "
                                   "their invite link; the move-in goes ahead either way")


class MoveInIn(BaseModel):
    bed_id: UUID
    resident: ResidentIn
    consent_challenge_id: UUID | None = Field(
        default=None, description="Verified code from POST /move-in/consent (sent to the resident's own phone; only "
                                  "while SMS is on)")
    consent_upload_id: UUID | None = Field(
        default=None, description="\"Consent given on paper\": the completed upload (purpose consent_form) of the "
                                  "signed form's photo, for this bed's property")
    language: Language | None = Field(
        default=None, description="Language for the resident's messages; defaults to the consent code's language, "
                                  "else Telugu")
    booking_id: UUID | None = Field(default=None, description="The confirmed booking this move-in completes")
    move_in_date: date | None = None
    rent_paise: int | None = Field(default=None, gt=0, description="Defaults to the room rent")
    deposit_paise: int = Field(default=0, ge=0)
    deposit_paid: bool = False
    deposit_method: Literal["upi", "cash", "bank", "card"] | None = None
    deposit_ref: str | None = None


class Deduction(BaseModel):
    amount_paise: int = Field(gt=0)
    reason: str = Field(min_length=5)
    evidence_url: str | None = None
    evidence_upload_id: UUID | None = Field(default=None, description="Completed upload, purpose deduction_photo")


class MoveOutIn(BaseModel):
    move_out_date: date | None = None
    deductions: list[Deduction] = []
    refund_paise: int = Field(default=0, ge=0)
    refund_method: Literal["upi", "cash", "bank", "online"] | None = Field(
        default=None, description="online: back through the gateway to the resident's paid deposit (part allowed)")
    refund_ref: str | None = None


class Stay(BaseModel):
    id: UUID
    ref: str = Field(description="Readable move-in reference (MI-), shown to the owner and the resident")
    bed_id: UUID
    resident_id: UUID
    move_in_date: date
    move_out_date: date | None
    rent_paise: int
    deposit_paise: int
    notice_given_on: date | None
    created_at: datetime
    closed_at: datetime | None


class StaySummary(BaseModel):
    id: UUID
    ref: str = Field(description="Readable move-in reference (MI-), shown to the owner and the resident")
    bed_id: UUID
    resident_id: UUID
    move_in_date: date
    move_out_date: date | None
    rent_paise: int
    deposit_paise: int


LedgerEntryType = Literal["rent_due", "electricity_due", "payment", "deposit_received", "deposit_deduction",
                          "deposit_refund", "adjustment", "reversal"]


class StatementEntry(BaseModel):
    id: int
    entry_type: LedgerEntryType
    amount_paise: int
    period: date | None
    method: str | None
    external_ref: str | None
    reason: str | None
    reverses_entry_id: int | None
    created_at: datetime
    reversed: bool


class StayBalances(BaseModel):
    stay_id: UUID
    rent_outstanding_paise: int
    deposit_held_paise: int
    deposit_deducted_paise: int


class Statement(BaseModel):
    stay: StaySummary
    entries: list[StatementEntry]
    balances: StayBalances


class RentCredit(BaseModel):
    """Rent given back at move-out for the days not stayed of one period (screens build the reason from these)."""
    amount_paise: int
    period_start: date
    period_end: date = Field(description="Last day of the period")
    days_stayed: int
    days_charged: int


class SettlementDeduction(BaseModel):
    amount_paise: int
    reason: str


class MoveOutSettlement(BaseModel):
    """The final settlement of a stay that has moved out, computed from the ledger (reversed entries left out)."""
    move_out_date: date
    rent_charged_paise: int = Field(description="All rent charged for the stay, electricity included (Pending rent "
                                                "counts both)")
    electricity_charged_paise: int = Field(default=0, description="The electricity part of rent_charged_paise "
                                                                  "(meter readings, docs/adr/0038)")
    rent_paid_paise: int = Field(description="Payments and waivers, booking amount included (not move-out credits)")
    rent_credits: list[RentCredit] = Field(description="Move-out credits, each on its own line with its reason")
    rent_credited_paise: int = Field(description="Sum of rent_credits")
    pending_rent_paise: int = Field(description="Rent charged and not paid, waived or credited; never negative")
    rent_paid_ahead_paise: int = Field(
        description="Paid beyond the rent charged (e.g. a booking amount before any rent was billed); "
                    "not refunded automatically")
    deposit_held_paise: int = Field(description="Deposit held at move-out (deposit received)")
    deductions: list[SettlementDeduction] = Field(description="Each deduction with its reason")
    deducted_paise: int
    refund_paise: int
    refund_method: str | None
    refund_ref: str | None
    balanced: bool = Field(description="Deductions + refund = deposit held")


def move_out_settlement(conn: psycopg.Connection, stay_id: UUID, move_out_date: date) -> dict:
    """One place that adds up a moved-out stay (docs/design/MONEY-WORDS.md); screens and the PDF show these."""
    sums = conn.execute(
        """SELECT coalesce(sum(amount_paise) FILTER (WHERE entry_type IN ('rent_due', 'electricity_due')), 0)::bigint
                      AS charged,
                  coalesce(sum(amount_paise) FILTER (WHERE entry_type = 'electricity_due'), 0)::bigint AS electricity,
                  coalesce(sum(amount_paise) FILTER (WHERE entry_type = 'payment' OR (entry_type = 'adjustment'
                      AND adjustment_kind IS DISTINCT FROM 'move_out_credit')), 0)::bigint AS paid,
                  coalesce(sum(amount_paise) FILTER (WHERE entry_type = 'deposit_received'), 0)::bigint AS held,
                  coalesce(sum(amount_paise) FILTER (WHERE entry_type = 'deposit_deduction'), 0)::bigint AS deducted,
                  coalesce(sum(amount_paise) FILTER (WHERE entry_type = 'deposit_refund'), 0)::bigint AS refund
           FROM ledger_effective WHERE stay_id = %s""", (stay_id,)).fetchone()
    deductions = conn.execute(
        """SELECT amount_paise, reason FROM ledger_effective
           WHERE stay_id = %s AND entry_type = 'deposit_deduction' ORDER BY id""", (stay_id,)).fetchall()
    stay = conn.execute("SELECT rent_day, move_in_date FROM stays WHERE id = %s", (stay_id,)).fetchone()
    credits = []
    for c in conn.execute(
            """SELECT amount_paise, period FROM ledger_effective
               WHERE stay_id = %s AND adjustment_kind = 'move_out_credit' ORDER BY period""", (stay_id,)).fetchall():
        start, end = rent.period_in_month(c["period"].year, c["period"].month, stay["rent_day"])
        stayed, charged = rent.credit_days(c["period"], stay["rent_day"], stay["move_in_date"], move_out_date)
        credits.append({"amount_paise": c["amount_paise"], "period_start": max(start, stay["move_in_date"]),
                        "period_end": end - timedelta(days=1), "days_stayed": stayed, "days_charged": charged})
    credited = sum(c["amount_paise"] for c in credits)
    refund = conn.execute(
        """SELECT method, external_ref FROM ledger_effective
           WHERE stay_id = %s AND entry_type = 'deposit_refund' ORDER BY id DESC LIMIT 1""", (stay_id,)).fetchone()
    return {"move_out_date": move_out_date, "rent_charged_paise": sums["charged"],
            "electricity_charged_paise": sums["electricity"], "rent_paid_paise": sums["paid"],
            "rent_credits": credits, "rent_credited_paise": credited,
            "pending_rent_paise": max(0, sums["charged"] - sums["paid"] - credited),
            "rent_paid_ahead_paise": max(0, sums["paid"] + credited - sums["charged"]),
            "deposit_held_paise": sums["held"],
            "deductions": [{"amount_paise": d["amount_paise"], "reason": d["reason"] or ""} for d in deductions],
            "deducted_paise": sums["deducted"], "refund_paise": sums["refund"],
            "refund_method": refund["method"] if refund else None,
            "refund_ref": refund["external_ref"] if refund else None,
            "balanced": sums["deducted"] + sums["refund"] == sums["held"]}


@router.post("/stays/move-in", status_code=201, response_model=Stay)
def move_in(body: MoveInIn, user: CurrentUser = Depends(require("residents.manage")),
             conn: psycopg.Connection = Depends(get_conn, scope="function")):
    # Consent never blocks a move-in (migration 084): a code, a signed paper form, or pending (the invite link asks).
    # Saying it was given needs one of the two proofs, and a proof needs the tick.
    proofs = (body.consent_challenge_id is not None) + (body.consent_upload_id is not None)
    if proofs > 1:
        raise ApiError(422, "validation_failed", "Send a consent code or a paper form, not both")
    if (proofs == 1) != body.resident.consent_given:
        raise ApiError(422, "consent_required")
    move_in_date = body.move_in_date or today_ist()
    if move_in_date > today_ist():
        raise ApiError(422, "future_move_in")

    bed = conn.execute(
        """SELECT bs.*, p.operator_id, p.gender_policy::text AS gender_policy
           FROM bed_status bs JOIN properties p ON p.id = bs.property_id WHERE bs.bed_id = %s""",
        (body.bed_id,),
    ).fetchone()
    if not bed or bed["operator_id"] not in user.operator_ids:
        raise ApiError(404, "bed_not_found")
    booking = None
    if body.booking_id:
        booking = conn.execute("SELECT * FROM bookings WHERE id = %s FOR UPDATE", (body.booking_id,)).fetchone()
        if not booking or booking["property_id"] != bed["property_id"]:
            raise ApiError(404, "request_not_found")
        if booking["status"] != "confirmed" or booking["bed_id"] != body.bed_id:
            raise ApiError(409, "request_wrong_state", "Only a confirmed booking for this bed can move in")
        # The booking's hold gives way to the stay in the same transaction (bed_claims stays exclusive).
        conn.execute("UPDATE bed_holds SET released_at = now(), release_reason = 'moved_in' "
                     "WHERE booking_id = %s AND released_at IS NULL", (booking["id"],))
        bed = conn.execute(
            """SELECT bs.*, p.operator_id, p.gender_policy::text AS gender_policy
               FROM bed_status bs JOIN properties p ON p.id = bs.property_id WHERE bs.bed_id = %s""",
            (body.bed_id,)).fetchone()
    challenge = None
    if body.consent_challenge_id is not None:
        challenge = consent.use(conn, body.consent_challenge_id, operator_id=bed["operator_id"],
                                phone=body.resident.phone)
        method, version = "otp", challenge["notice_version"]
    elif body.consent_upload_id is not None:
        attach_check(conn, body.consent_upload_id, "consent_form", bed["property_id"])
        method, version = "paper", settings.privacy_notice_version
    else:
        method, version = "pending", None
    language = body.language or (challenge["language"] if challenge and challenge["language"] in LANGUAGES
                                 else "te")
    # The notice's language: the code's message for otp, the chosen language for a paper form.
    consent_language = challenge["language"] if challenge and challenge["language"] in LANGUAGES else language
    if bed["status"] != "vacant":
        raise ApiError(409, "bed_not_available", f"The bed is {bed['status']}")
    policy, gender = bed["gender_policy"], body.resident.gender
    if (policy == "girls" and gender != "female") or (policy == "boys" and gender != "male"):
        raise ApiError(422, "gender_policy_mismatch", f"This is a {policy}-only property")

    r = body.resident
    resident = conn.execute(
        """INSERT INTO residents (operator_id, full_name, phone, gender, id_type, id_masked,
               id_reference, permanent_address, occupation, employer_or_institute,
               emergency_contact_name, emergency_contact_phone, consent_version, consent_at,
               consent_method, consent_challenge_id, consent_upload_id, language, consent_language)
           VALUES (%(op)s, %(name)s, %(phone)s, %(gender)s, %(id_type)s, %(id_masked)s, %(id_ref)s, %(address)s,
                   %(occupation)s, %(employer)s, %(ec_name)s, %(ec_phone)s, %(version)s,
                   CASE WHEN %(method)s::text = 'pending' THEN NULL ELSE now() END, %(method)s, %(challenge)s,
                   %(upload)s, %(language)s,
                   CASE WHEN %(method)s::text = 'pending' THEN NULL ELSE %(consent_language)s END)
           ON CONFLICT (operator_id, phone) DO UPDATE SET
               full_name = EXCLUDED.full_name, permanent_address = EXCLUDED.permanent_address,
               occupation = EXCLUDED.occupation, employer_or_institute = EXCLUDED.employer_or_institute,
               emergency_contact_name = EXCLUDED.emergency_contact_name,
               emergency_contact_phone = EXCLUDED.emergency_contact_phone,
               language = EXCLUDED.language,
               -- A move-in without consent keeps the consent a returning resident already gave.
               consent_version = CASE WHEN EXCLUDED.consent_method = 'pending'
                   THEN residents.consent_version ELSE EXCLUDED.consent_version END,
               consent_at = CASE WHEN EXCLUDED.consent_method = 'pending'
                   THEN residents.consent_at ELSE EXCLUDED.consent_at END,
               consent_method = CASE WHEN EXCLUDED.consent_method = 'pending'
                   THEN residents.consent_method ELSE EXCLUDED.consent_method END,
               consent_challenge_id = CASE WHEN EXCLUDED.consent_method = 'pending'
                   THEN residents.consent_challenge_id ELSE EXCLUDED.consent_challenge_id END,
               consent_upload_id = CASE WHEN EXCLUDED.consent_method = 'pending'
                   THEN residents.consent_upload_id ELSE EXCLUDED.consent_upload_id END,
               consent_language = CASE WHEN EXCLUDED.consent_method = 'pending'
                   THEN residents.consent_language ELSE EXCLUDED.consent_language END
           RETURNING id, consent_method""",
        {"op": bed["operator_id"], "name": r.full_name, "phone": r.phone, "gender": r.gender, "id_type": r.id_type,
         "id_masked": r.id_masked, "id_ref": r.id_reference, "address": r.permanent_address,
         "occupation": r.occupation, "employer": r.employer_or_institute, "ec_name": r.emergency_contact_name,
         "ec_phone": r.emergency_contact_phone, "version": version, "method": method,
         "challenge": challenge["id"] if challenge else None, "upload": body.consent_upload_id,
         "language": language, "consent_language": consent_language},
    ).fetchone()
    if body.consent_upload_id is not None:  # the signed form belongs to this resident from now on
        conn.execute("UPDATE uploads SET resident_id = %s WHERE id = %s", (resident["id"], body.consent_upload_id))

    if booking is not None:
        # The tenant who booked holds the resident record (ADR 0036 §8): their stay shows without an invite. A record
        # already linked to another account keeps that link.
        conn.execute("UPDATE residents SET user_id = %s WHERE id = %s AND user_id IS NULL",
                     (booking["tenant_user_id"], resident["id"]))

    stay = conn.execute(
        """INSERT INTO stays (bed_id, resident_id, move_in_date, rent_paise, deposit_paise, created_by, booking_id)
           VALUES (%s, %s, %s, %s, %s, %s, %s) RETURNING *""",
        (body.bed_id, resident["id"], move_in_date,
         body.rent_paise or (booking["rent_paise"] if booking else bed["monthly_rent_paise"]),
         body.deposit_paise, user.id, booking["id"] if booking else None),
    ).fetchone()
    if booking:
        requests.set_actor(conn, user.id)
        conn.execute("UPDATE bookings SET status = 'moved_in', stay_id = %s WHERE id = %s",
                     (stay["id"], booking["id"]))
        payments.credit_booking_amount(conn, booking, stay["id"], user.id)

    if body.deposit_paid and body.deposit_paise > 0:
        conn.execute(
            """INSERT INTO ledger_entries (stay_id, entry_type, amount_paise, method, external_ref, created_by)
               VALUES (%s, 'deposit_received', %s, %s, %s, %s)""",
            (stay["id"], body.deposit_paise, body.deposit_method or "cash", body.deposit_ref, user.id),
        )
    audit(conn, user.id, "stay.move_in", "stay", str(stay["id"]),
          {"bed_id": str(body.bed_id), "resident_id": str(resident["id"]), "consent": resident["consent_method"]})
    if method != "pending":
        consent.audited(conn, user.id, resident["id"], method, consent_language, stay_id=stay["id"],
                        upload_id=body.consent_upload_id,
                        version=version)
    return stay


class MoveOutPreview(BaseModel):
    move_out_date: date
    final_rent_paise: int = Field(description="Charge for the last period when it was never raised (days stayed)")
    rent_credit_paise: int = Field(description="Rent given back for the days after the move-out day")
    pending_rent_paise: int = Field(description="Pending rent once the move-out is recorded on this date")


@router.get("/stays/{stay_id}/move-out-preview", response_model=MoveOutPreview)
def preview_move_out(stay_id: UUID, move_out_date: date | None = None,
                     user: CurrentUser = Depends(require("residents.manage")),
                     conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """What moving out on this date does to rent (the last period prorated like the first), before the owner
    settles the deposit. Writes nothing."""
    stay = load_stay(conn, user, stay_id)
    if stay["move_out_date"] is not None:
        raise ApiError(409, "stay_closed")
    on = move_out_date or today_ist()
    if not stay["move_in_date"] <= on <= today_ist():
        raise ApiError(422, "validation_failed", "Move-out date must be between the move-in date and today")
    out = rent.move_out_rent(conn, stay_id, on)
    return {"move_out_date": on, "final_rent_paise": out["final_charge"][1] if out["final_charge"] else 0,
            "rent_credit_paise": sum(c[1] for c in out["credits"]), "pending_rent_paise": out["pending_rent_paise"]}


@router.post("/stays/{stay_id}/move-out", response_model=Statement)
def move_out(stay_id: UUID, body: MoveOutIn, user: CurrentUser = Depends(require("residents.manage")),
              conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Closes the stay and settles the deposit in the same transaction.
    Rule: deductions + refund must equal the deposit held — nothing is silently kept."""
    stay = load_stay(conn, user, stay_id)
    # Locked for the whole move-out: a second submit waits here, then finds the stay closed (409), and the rent job
    # never charges a stay in the middle of moving out (rent._raise takes the same lock).
    if conn.execute("SELECT move_out_date FROM stays WHERE id = %s FOR UPDATE", (stay_id,)).fetchone()[
            "move_out_date"] is not None:
        raise ApiError(409, "stay_closed")
    out_date = body.move_out_date or today_ist()
    if not stay["move_in_date"] <= out_date <= today_ist():
        raise ApiError(422, "validation_failed", "Move-out date must be between the move-in date and today")

    held = conn.execute("SELECT deposit_held_paise FROM stay_balances WHERE stay_id = %s",
                        (stay_id,)).fetchone()["deposit_held_paise"]
    settled = sum(d.amount_paise for d in body.deductions) + body.refund_paise
    if settled != held:
        raise ApiError(422, "deposit_mismatch",
                       f"Deposit held is {held} paise; deductions + refund = {settled}. They must match.")

    if any(d.evidence_upload_id for d in body.deductions):
        prop = conn.execute("SELECT r.property_id FROM stays s JOIN beds b ON b.id = s.bed_id "
                            "JOIN rooms r ON r.id = b.room_id WHERE s.id = %s", (stay_id,)).fetchone()["property_id"]
        for d in body.deductions:
            if d.evidence_upload_id:
                attach_check(conn, d.evidence_upload_id, "deduction_photo", prop)
    for d in body.deductions:
        conn.execute(
            """INSERT INTO ledger_entries (stay_id, entry_type, amount_paise, reason, evidence_url, evidence_upload_id,
                                           created_by)
               VALUES (%s, 'deposit_deduction', %s, %s, %s, %s, %s)""",
            (stay_id, d.amount_paise, d.reason, d.evidence_url, d.evidence_upload_id, user.id),
        )
    if body.refund_paise:
        method, ref = body.refund_method or "upi", body.refund_ref
        if method == "online":
            method, ref = _refund_deposit_online(conn, user, stay, body.refund_paise)
        conn.execute(
            """INSERT INTO ledger_entries (stay_id, entry_type, amount_paise, method, external_ref, created_by)
               VALUES (%s, 'deposit_refund', %s, %s, %s, %s)""",
            (stay_id, body.refund_paise, method, ref, user.id),
        )
    conn.execute("UPDATE stays SET move_out_date = %s, closed_at = now() WHERE id = %s",
                 (out_date, stay_id))
    settled = rent.settle_move_out(conn, stay_id, out_date, user.id)
    audit(conn, user.id, "stay.move_out", "stay", str(stay_id),
          {"deductions": [d.model_dump() for d in body.deductions], "refund_paise": body.refund_paise,
           "final_rent_paise": settled["final_charge"][1] if settled["final_charge"] else 0,
           "rent_credited_paise": sum(c[1] for c in settled["credits"])})
    return statement(stay_id, user, conn)


def _refund_deposit_online(conn: psycopg.Connection, user: CurrentUser, stay: dict, amount: int) -> tuple[str, str]:
    """Returns the deposit through the gateway: the resident's paid online deposit order is refunded for `amount`
    (all or part of it). Returns the ledger method and the RF- reference."""
    if not user.can("ledger.reverse", operator_id=stay["operator_id"]):
        raise ApiError(403, "forbidden")
    order = conn.execute(
        """SELECT * FROM payment_orders WHERE stay_id = %s AND purpose = 'deposit' AND status = 'paid'
             AND payment_method = 'gateway' ORDER BY paid_at DESC LIMIT 1""", (stay["id"],)).fetchone()
    if order is None or order["amount_paise"] < amount:
        raise ApiError(409, "deposit_not_paid_online")
    # A refund the gateway already made for this deposit whose move-out was lost (our transaction rolled back after the
    # call; reconciliation recorded it) is used, not refused: same amount, not yet in the ledger.
    earlier = conn.execute(
        """SELECT r.* FROM refunds r WHERE r.payment_order_id = %s AND r.status <> 'failed' AND r.amount_paise = %s
             AND NOT EXISTS (SELECT 1 FROM ledger_entries le WHERE le.stay_id = %s AND le.entry_type = 'deposit_refund'
                             AND le.external_ref = r.ref)""", (order["id"], amount, stay["id"])).fetchone()
    refund = earlier or payments.start_refund(conn, order, "Deposit returned at move-out", user.id,
                                              amount_paise=amount)
    return order["method"] or "other", refund["ref"]


@router.get("/stays/{stay_id}/statement", response_model=Statement)
def statement(stay_id: UUID, user: CurrentUser = Depends(require("ledger.read")),
              conn: psycopg.Connection = Depends(get_conn, scope="function")):
    stay = load_stay(conn, user, stay_id)
    entries = conn.execute(
        """SELECT e.id, e.entry_type::text AS entry_type, e.amount_paise, e.period, e.method,
                  e.external_ref, e.reason, e.reverses_entry_id, e.created_at,
                  EXISTS (SELECT 1 FROM ledger_entries r WHERE r.reverses_entry_id = e.id) AS reversed
           FROM ledger_entries e WHERE e.stay_id = %s ORDER BY e.id""",
        (stay_id,),
    ).fetchall()
    balances = conn.execute("SELECT * FROM stay_balances WHERE stay_id = %s", (stay_id,)).fetchone()
    return {"stay": {k: stay[k] for k in ("id", "ref", "bed_id", "resident_id", "move_in_date", "move_out_date",
                                          "rent_paise", "deposit_paise")},
            "entries": entries, "balances": balances}


@router.get("/stays/{stay_id}/settlement.pdf", response_class=Response,
            responses={200: {"description": "Move-out settlement statement (PDF)",
                             "content": {"application/pdf": {"schema": {"type": "string", "format": "binary"}}}}})
def settlement_statement_pdf(stay_id: UUID, language: Language = "en",
                             user: CurrentUser = Depends(require("ledger.read")),
                             conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """The final settlement after move-out: rent, deposit held, deductions with reasons, refund. Audited."""
    stay = load_stay(conn, user, stay_id)
    if stay["move_out_date"] is None:
        raise ApiError(409, "stay_open")
    row = conn.execute(
        """SELECT s.ref, s.move_in_date, res.full_name AS resident, p.name AS property, r.label AS room,
                  b.label AS bed
           FROM stays s JOIN residents res ON res.id = s.resident_id JOIN beds b ON b.id = s.bed_id
           JOIN rooms r ON r.id = b.room_id JOIN properties p ON p.id = r.property_id WHERE s.id = %s""",
        (stay_id,)).fetchone()
    data = pdf.settlement_pdf(row | move_out_settlement(conn, stay_id, stay["move_out_date"]), language)
    audit(conn, user.id, "document.settlement_download", "stay", str(stay_id), {"language": language})
    return Response(data, media_type="application/pdf", headers={
        "Content-Disposition": f'attachment; filename="settlement-{row["ref"]}.pdf"', "Cache-Control": "no-store"})
