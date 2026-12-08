"""Object storage over the S3 API (docs/adr/0012, 0014, 0030, 0033). AWS S3 in S3_REGION (ap-south-2) on QA and
PROD, MinIO locally; only endpoint, region and credentials (env) differ. On AWS the instance role supplies the
credentials (S3_ACCESS_KEY_ID / S3_SECRET_ACCESS_KEY empty) and S3_ENDPOINT_URL stays empty (boto3 picks the
regional endpoint). The third bucket of an environment, S3_BACKUPS_BUCKET, is for backups only: the app never
touches it.

Two buckets:
- DOCS (S3_DOCS_BUCKET; settings.s3_private_bucket): raw uploads, documents, ID images, CCTV photos, unapproved photos.
  Never public; read only through short-lived presigned GETs from an access-checked endpoint.
- MEDIA (S3_MEDIA_BUCKET): approved WebP photos only, public through CloudFront
  (MEDIA_CDN_URL). Nothing else is ever written there.

Two clients because presigned URLs embed the host in their signature: the API talks to storage on
an internal address (http://minio:9000 in Docker); browsers and phones use the public one."""
import json
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from functools import cache
from uuid import uuid4

import boto3
from botocore.client import BaseClient
from botocore.config import Config
from botocore.exceptions import ClientError

from app.config import settings

PUT_EXPIRES_SECONDS = 600


def _client(endpoint: str) -> BaseClient:
    return boto3.client(
        "s3",
        endpoint_url=endpoint or None,  # empty on AWS: the regional endpoint of S3_REGION
        region_name=settings.s3_region,
        # None (not "") lets boto3 use the task role on AWS.
        aws_access_key_id=settings.s3_access_key_id or None,
        aws_secret_access_key=settings.s3_secret_access_key or None,
        config=Config(signature_version="s3v4", s3={"addressing_style": "path"},
                      request_checksum_calculation="when_required", response_checksum_validation="when_required"),
    )


@cache
def internal() -> BaseClient:
    return _client(settings.s3_endpoint_url)


@cache
def public() -> BaseClient:
    return _client(settings.s3_public_endpoint_url)


def private_bucket() -> str:
    return settings.s3_private_bucket


def media_bucket() -> str:
    return settings.s3_media_bucket


def raw_upload_key() -> str:
    """Where an untrusted original lands before checks/processing. Random: no personal data."""
    return f"raw/{uuid4()}"


def presign_put(key: str, content_type: str, content_length: int | None = None,
                expires: int = PUT_EXPIRES_SECONDS) -> str:
    """Presigned PUT into the PRIVATE bucket. Content-Type (and Content-Length when given) are part
    of the signature, so the client must upload exactly what it declared."""
    params = {"Bucket": private_bucket(), "Key": key, "ContentType": content_type}
    if content_length is not None:
        params["ContentLength"] = content_length
    return public().generate_presigned_url("put_object", Params=params, ExpiresIn=expires)


def presign_get(key: str, expires: int | None = None) -> str:
    """Presigned GET from the PRIVATE bucket; at most settings.private_get_ttl_seconds."""
    ttl = min(expires or settings.private_get_ttl_seconds, settings.private_get_ttl_seconds)
    return public().generate_presigned_url("get_object", Params={"Bucket": private_bucket(), "Key": key},
                                           ExpiresIn=ttl)


def media_url(key: str) -> str:
    return f"{settings.media_public_base_url.rstrip('/')}/{key}"


@dataclass(frozen=True)
class ObjectInfo:
    size: int
    content_type: str


def head(key: str) -> ObjectInfo | None:
    try:
        r = internal().head_object(Bucket=private_bucket(), Key=key)
        return ObjectInfo(size=r["ContentLength"], content_type=r.get("ContentType", ""))
    except ClientError as e:
        if e.response.get("Error", {}).get("Code") in ("404", "NoSuchKey", "NotFound"):
            return None
        raise


def get_bytes(key: str, *, max_bytes: int | None = None) -> bytes:
    kwargs = {"Bucket": private_bucket(), "Key": key}
    if max_bytes:
        kwargs["Range"] = f"bytes=0-{max_bytes - 1}"
    return internal().get_object(**kwargs)["Body"].read()


def lock_until(key: str, now: datetime | None = None) -> datetime | None:
    """Object Lock retain-until for a private key, or None when the key is not locked (S3_LOCK_DAYS=0 or a
    prefix outside S3_LOCK_PREFIXES)."""
    if settings.s3_lock_days < 1 or not key.startswith(settings.s3_lock_prefixes):
        return None
    return (now or datetime.now(UTC)) + timedelta(days=settings.s3_lock_days)


def put_bytes(key: str, data: bytes, content_type: str) -> None:
    params = {"Bucket": private_bucket(), "Key": key, "Body": data, "ContentType": content_type}
    until = lock_until(key)
    if until:
        # GOVERNANCE: the app's role cannot shorten or bypass it; a break-glass role with
        # s3:BypassGovernanceRetention can (e.g. a court-ordered erasure). S3 needs a checksum with a lock.
        params |= {"ObjectLockMode": "GOVERNANCE", "ObjectLockRetainUntilDate": until, "ChecksumAlgorithm": "SHA256"}
    internal().put_object(**params)


def publish_to_media(private_key: str, media_key: str, content_type: str = "image/webp") -> None:
    """Copy an approved, already-processed photo to the public media bucket."""
    # TaggingDirective REPLACE (no tags): copying the GuardDuty scan tag would need tagging permissions the
    # instance role does not have, and the media bucket has no use for it.
    internal().copy_object(Bucket=media_bucket(), Key=media_key, ContentType=content_type,
                           MetadataDirective="REPLACE", CacheControl="public, max-age=31536000, immutable",
                           TaggingDirective="REPLACE",
                           CopySource={"Bucket": private_bucket(), "Key": private_key})


def copy_private(source_key: str, target_key: str) -> None:
    """Copy within the private bucket (quarantine). Tags are not copied (see publish_to_media)."""
    internal().copy_object(Bucket=private_bucket(), Key=target_key, TaggingDirective="REPLACE",
                           CopySource={"Bucket": private_bucket(), "Key": source_key})


def get_tag(key: str, name: str) -> str | None:
    """One tag of a private object (the GuardDuty malware verdict), or None when it has no such tag or the object
    is missing. Needs s3:GetObjectTagging; the instance role may never write tags (modules/server/iam.tf)."""
    try:
        tags = internal().get_object_tagging(Bucket=private_bucket(), Key=key)["TagSet"]
    except ClientError as e:
        if e.response.get("Error", {}).get("Code") in ("404", "NoSuchKey", "NotFound"):
            return None
        raise
    return next((t["Value"] for t in tags if t["Key"] == name), None)


def put_tag(key: str, name: str, value: str) -> None:
    """Local/CI only (MALWARE_SCANNER=simulated stands in for GuardDuty). Denied to the instance role on AWS."""
    internal().put_object_tagging(Bucket=private_bucket(), Key=key,
                                  Tagging={"TagSet": [{"Key": name, "Value": value}]})


def delete(key: str, *, bucket: str | None = None) -> None:
    internal().delete_object(Bucket=bucket or private_bucket(), Key=key)


def exists(key: str, *, bucket: str | None = None) -> bool:
    try:
        internal().head_object(Bucket=bucket or private_bucket(), Key=key)
        return True
    except ClientError as e:
        if e.response.get("Error", {}).get("Code") in ("404", "NoSuchKey", "NotFound"):
            return False
        raise


def ensure_bucket() -> None:
    """Local dev/CI only (S3_AUTO_CREATE_BUCKET=true): create both buckets and make MEDIA public-read,
    as the CDN serves the real media bucket. Real buckets come from Terraform (infra/terraform/modules/storage)."""
    if not settings.s3_auto_create_bucket:
        return
    client = internal()
    for bucket in (private_bucket(), media_bucket()):
        try:
            client.head_bucket(Bucket=bucket)
        except ClientError:
            client.create_bucket(Bucket=bucket)
    policy = {"Version": "2012-10-17", "Statement": [{
        "Effect": "Allow", "Principal": {"AWS": ["*"]}, "Action": ["s3:GetObject"],
        "Resource": [f"arn:aws:s3:::{media_bucket()}/*"]}]}
    client.put_bucket_policy(Bucket=media_bucket(), Policy=json.dumps(policy))
