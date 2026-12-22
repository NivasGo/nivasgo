"""SES events via Amazon SNS (HTTPS subscription).

Setup (Terraform, modules/ses): SES configuration set (SES_CONFIGURATION_SET) -> event destination SNS topic
(Send, Delivery, Bounce, Complaint, Reject, DeliveryDelay, RenderingFailure) -> HTTPS subscription to
https://<domain>/api/webhooks/ses (infra task ses-events-subscribe). The topic ARN is in SES_SNS_TOPIC_ARNS.
Each event is stored on the email's outbox row (delivery_event, matched by SES message id). A bounce, reject or
rendering failure marks the row failed and counts as an email failure on the Integrations page. Permanent bounces
and complaints add the address (as a hash) to email_suppressions; notify() then marks emails to it as
'suppressed' instead of sending.
"""
import json
import logging
import urllib.request

import psycopg
from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel
from starlette.concurrency import run_in_threadpool

from app.config import settings
from app.db import get_conn
from app.errors import ApiError
from app.notifications import sns
from app.notifications.service import email_hash

router = APIRouter(prefix="/webhooks/ses", tags=["webhooks"])
log = logging.getLogger(__name__)

# Tests replace these; production uses the real network.
fetch_cert = sns._fetch_cert


def confirm_subscription(url: str) -> None:
    with urllib.request.urlopen(url, timeout=5) as resp:  # noqa: S310 - host validated by caller
        resp.read()


class SesWebhookAck(BaseModel):
    status: str
    suppressed: int = 0


def _allowed_topics() -> set[str]:
    return {t.strip() for t in settings.ses_sns_topic_arns.split(",") if t.strip()}


@router.post("", response_model=SesWebhookAck)
async def ses_events_webhook(request: Request, conn: psycopg.Connection = Depends(get_conn, scope="function")):
    try:
        msg = json.loads(await request.body())
        # Off the event loop: the first message from a signing certificate downloads it (urlopen, up to 5 s).
        await run_in_threadpool(sns.verify, msg, fetch_cert=fetch_cert)
    except (ValueError, KeyError, sns.SnsVerificationError) as e:
        raise ApiError(401, "signature_invalid") from e
    if msg.get("TopicArn") not in _allowed_topics():
        raise ApiError(403, "signature_invalid", "Topic not allowed")

    if msg["Type"] == "SubscriptionConfirmation":
        url = msg.get("SubscribeURL", "")
        if not sns.CERT_HOST.match(url.split("/")[2] if url.count("/") >= 2 else ""):
            raise ApiError(403, "signature_invalid", "Untrusted SubscribeURL")
        await run_in_threadpool(confirm_subscription, url)
        return SesWebhookAck(status="subscribed")
    if msg["Type"] != "Notification":
        return SesWebhookAck(status="ignored")
    event = json.loads(msg["Message"])
    count = await run_in_threadpool(_suppress, conn, event)
    await run_in_threadpool(_record_event, conn, event)
    return SesWebhookAck(status="processed", suppressed=count)


# Later events win; Send < DeliveryDelay < Delivery < Complaint < Bounce/Reject/RenderingFailure.
_ORDER = ["Send", "DeliveryDelay", "Delivery", "Complaint", "Bounce", "Reject", "RenderingFailure"]
_FAILED = {"Bounce", "Reject", "RenderingFailure"}


def _record_event(conn: psycopg.Connection, event: dict) -> None:
    kind = event.get("eventType") or event.get("notificationType")
    message_id = (event.get("mail") or {}).get("messageId")
    if kind not in _ORDER or not message_id:
        return
    row = conn.execute(
        """UPDATE notifications_outbox
           SET delivery_event = %(kind)s, delivery_event_at = now(),
               status = CASE WHEN %(failed)s THEN 'failed' ELSE status END,
               last_error = CASE WHEN %(failed)s THEN 'SesEvent: ' || %(kind)s ELSE last_error END
           WHERE provider_message_id = %(id)s AND channel = 'email_ses'
             AND (delivery_event IS NULL
                  OR array_position(%(order)s::text[], delivery_event) <= array_position(%(order)s::text[], %(kind)s))
           RETURNING id""",
        {"kind": kind, "failed": kind in _FAILED, "id": message_id, "order": _ORDER}).fetchone()
    if row and kind in _FAILED:
        from app.notifications.service import _record_delivery
        _record_delivery("email_ses", False, kind)


def _suppress(conn: psycopg.Connection, event: dict) -> int:
    kind = event.get("notificationType") or event.get("eventType")
    addresses: list[str] = []
    reason = None
    if kind == "Bounce" and event.get("bounce", {}).get("bounceType") == "Permanent":
        reason = "bounce"
        addresses = [r["emailAddress"] for r in event["bounce"].get("bouncedRecipients", [])]
    elif kind == "Complaint":
        reason = "complaint"
        addresses = [r["emailAddress"] for r in event.get("complaint", {}).get("complainedRecipients", [])]
    for a in addresses:
        conn.execute("""INSERT INTO email_suppressions (address_hash, reason, detail) VALUES (%s, %s, %s)
                        ON CONFLICT (address_hash) DO NOTHING""",
                     (email_hash(a), reason, kind))
    if addresses:
        log.info("ses: %s %s address(es) suppressed", len(addresses), reason)
    return len(addresses)
