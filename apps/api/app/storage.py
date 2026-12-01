"""Object storage over the S3 API. Cloudflare R2 in staging/production, MinIO locally; only the
endpoint and credentials (env) differ. Files are private: clients get short-lived presigned URLs.

Two clients because presigned URLs embed the host in their signature: the API talks to storage
on an internal address (http://minio:9000 in Docker), while browsers and phones need the public
one (http://localhost:9000 locally, the R2 endpoint in production)."""
from functools import cache
from uuid import uuid4

import boto3
from botocore.client import BaseClient
from botocore.config import Config
from botocore.exceptions import ClientError

from app.config import settings

PUT_EXPIRES_SECONDS = 600
GET_EXPIRES_SECONDS = 300


def _client(endpoint: str) -> BaseClient:
    if not endpoint:
        raise RuntimeError("S3_ENDPOINT_URL is not set")
    return boto3.client(
        "s3",
        endpoint_url=endpoint,
        region_name=settings.s3_region,
        aws_access_key_id=settings.s3_access_key_id,
        aws_secret_access_key=settings.s3_secret_access_key,
        config=Config(signature_version="s3v4", s3={"addressing_style": "path"}),
    )


@cache
def internal() -> BaseClient:
    return _client(settings.s3_endpoint_url)


@cache
def public() -> BaseClient:
    return _client(settings.s3_public_endpoint_url)


def raw_upload_key() -> str:
    """Where an untrusted original lands before the photo pipeline processes it."""
    return f"uploads/raw/{uuid4()}"


def presign_put(key: str, content_type: str, expires: int = PUT_EXPIRES_SECONDS) -> str:
    return public().generate_presigned_url(
        "put_object", Params={"Bucket": settings.s3_private_bucket, "Key": key, "ContentType": content_type},
        ExpiresIn=expires,
    )


def presign_get(key: str, expires: int = GET_EXPIRES_SECONDS) -> str:
    return public().generate_presigned_url(
        "get_object", Params={"Bucket": settings.s3_private_bucket, "Key": key}, ExpiresIn=expires,
    )


def get_bytes(key: str) -> bytes:
    return internal().get_object(Bucket=settings.s3_private_bucket, Key=key)["Body"].read()


def put_bytes(key: str, data: bytes, content_type: str) -> None:
    internal().put_object(Bucket=settings.s3_private_bucket, Key=key, Body=data, ContentType=content_type)


def delete(key: str) -> None:
    internal().delete_object(Bucket=settings.s3_private_bucket, Key=key)


def exists(key: str) -> bool:
    try:
        internal().head_object(Bucket=settings.s3_private_bucket, Key=key)
        return True
    except ClientError as e:
        if e.response.get("Error", {}).get("Code") in ("404", "NoSuchKey", "NotFound"):
            return False
        raise


def ensure_bucket() -> None:
    """Local dev convenience (S3_AUTO_CREATE_BUCKET=true). Real buckets are provisioned, not created by the app."""
    if not settings.s3_auto_create_bucket:
        return
    client = internal()
    try:
        client.head_bucket(Bucket=settings.s3_private_bucket)
    except ClientError:
        client.create_bucket(Bucket=settings.s3_private_bucket)
