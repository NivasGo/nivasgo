"""SES bounce/complaint notifications via Amazon SNS (HTTPS subscription).

Setup (production): SES configuration set -> event destination SNS topic (Bounce, Complaint) ->
HTTPS subscription to https://api.<domain>/webhooks/ses. Put the topic ARN in SES_SNS_TOPIC_ARNS.
Permanent bounces and complaints add the address (as a hash) to email_suppressions; notify()
then marks emails to it as 'suppressed' instead of sending.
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
        sns.verify(msg, fetch_cert=fetch_cert)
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
    count = await run_in_threadpool(_suppress, conn, json.loads(msg["Message"]))
    return SesWebhookAck(status="processed", suppressed=count)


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
