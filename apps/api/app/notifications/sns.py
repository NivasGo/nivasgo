"""Amazon SNS message signature verification (for SES bounce/complaint notifications).

https://docs.aws.amazon.com/sns/latest/dg/sns-verify-signature-of-message.html
- The signing certificate must come from https://sns.<region>.amazonaws.com/ (else anyone could
  sign with their own certificate).
- SignatureVersion 1 = SHA1withRSA, 2 = SHA256withRSA, over a canonical string of selected fields.
"""
import base64
import re
import urllib.request
from collections.abc import Callable
from functools import lru_cache
from urllib.parse import urlparse

from cryptography import x509
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import padding

CERT_HOST = re.compile(r"^sns\.[a-z0-9-]+\.amazonaws\.com(\.cn)?$")

_FIELDS = {
    "Notification": ["Message", "MessageId", "Subject", "Timestamp", "TopicArn", "Type"],
    "SubscriptionConfirmation": ["Message", "MessageId", "SubscribeURL", "Timestamp", "Token", "TopicArn", "Type"],
    "UnsubscribeConfirmation": ["Message", "MessageId", "SubscribeURL", "Timestamp", "Token", "TopicArn", "Type"],
}


class SnsVerificationError(Exception):
    pass


def string_to_sign(msg: dict) -> bytes:
    fields = _FIELDS.get(msg.get("Type", ""))
    if not fields:
        raise SnsVerificationError("unknown message type")
    out = ""
    for f in fields:
        if f in msg and msg[f] is not None:
            out += f"{f}\n{msg[f]}\n"
    return out.encode()


def _check_cert_url(url: str) -> None:
    u = urlparse(url)
    if u.scheme != "https" or not CERT_HOST.match(u.hostname or "") or not u.path.endswith(".pem"):
        raise SnsVerificationError("untrusted SigningCertURL")


@lru_cache(maxsize=16)
def _fetch_cert(url: str) -> bytes:
    with urllib.request.urlopen(url, timeout=5) as resp:  # noqa: S310 - URL validated above
        return resp.read()


def verify(msg: dict, fetch_cert: Callable[[str], bytes] = _fetch_cert) -> None:
    url = msg.get("SigningCertURL") or msg.get("SigningCertUrl") or ""
    _check_cert_url(url)
    version = msg.get("SignatureVersion")
    algo = {"1": hashes.SHA1(), "2": hashes.SHA256()}.get(str(version))
    if algo is None:
        raise SnsVerificationError("unsupported SignatureVersion")
    cert = x509.load_pem_x509_certificate(fetch_cert(url))
    try:
        cert.public_key().verify(base64.b64decode(msg["Signature"]), string_to_sign(msg),
                                 padding.PKCS1v15(), algo)  # type: ignore[union-attr,arg-type]
    except Exception as e:  # noqa: BLE001
        raise SnsVerificationError("bad signature") from e
