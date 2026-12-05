"""S3 Object Lock on the private bucket (docs/adr/0030): files/ objects are retained in GOVERNANCE mode, raw
uploads and photos are not, and a delete only hides a locked object. Runs against MinIO with a bucket created
with Object Lock, as the Terraform storage module creates the real one in ap-south-1."""
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from botocore.exceptions import ClientError

from app import storage
from app.config import Settings, check_production_settings, settings

LOCKED_BUCKET = "nivasgo-test-locked"
LOCK_MESSAGE = "S3_LOCK_DAYS must be at least 1 and S3_LOCK_PREFIXES must include files/ (Object Lock)"


@pytest.fixture()
def locked(monkeypatch):
    if not settings.s3_endpoint_url:
        pytest.skip("needs MinIO")
    client = storage.internal()
    try:
        client.head_bucket(Bucket=LOCKED_BUCKET)
    except ClientError:
        client.create_bucket(Bucket=LOCKED_BUCKET, ObjectLockEnabledForBucket=True)
    monkeypatch.setattr(settings, "s3_private_bucket", LOCKED_BUCKET)
    monkeypatch.setattr(settings, "s3_lock_days", 1)
    monkeypatch.setattr(settings, "s3_lock_prefixes", ("files/",))
    written: list[str] = []
    yield written
    # Clean up as a break-glass operator would: GOVERNANCE can be bypassed with the permission for it.
    for key in written:
        versions = client.list_object_versions(Bucket=LOCKED_BUCKET, Prefix=key)
        for v in versions.get("Versions", []) + versions.get("DeleteMarkers", []):
            client.delete_object(Bucket=LOCKED_BUCKET, Key=key, VersionId=v["VersionId"],
                                 BypassGovernanceRetention=True)


def test_files_are_locked_for_the_configured_days(locked):
    key = f"files/{uuid4()}.webp"
    locked.append(key)
    storage.put_bytes(key, b"document", "image/webp")
    r = storage.internal().get_object_retention(Bucket=LOCKED_BUCKET, Key=key)["Retention"]
    assert r["Mode"] == "GOVERNANCE"
    assert timedelta(hours=23) < r["RetainUntilDate"] - datetime.now(UTC) <= timedelta(days=1)


def test_raw_uploads_are_not_locked_and_their_delete_takes_effect(locked):
    key = storage.raw_upload_key()
    locked.append(key)
    storage.put_bytes(key, b"original with EXIF", "image/jpeg")
    with pytest.raises(ClientError):
        storage.internal().get_object_retention(Bucket=LOCKED_BUCKET, Key=key)
    storage.delete(key)
    assert not storage.exists(key)
    # The only version left is unlocked, so the lifecycle rule (noncurrent versions, 1 day) removes it.
    versions = storage.internal().list_object_versions(Bucket=LOCKED_BUCKET, Prefix=key).get("Versions", [])
    storage.internal().delete_object(Bucket=LOCKED_BUCKET, Key=key, VersionId=versions[0]["VersionId"])


def test_deleting_a_locked_file_hides_it_but_the_version_cannot_be_removed(locked):
    key = f"files/{uuid4()}.webp"
    locked.append(key)
    storage.put_bytes(key, b"cctv photo", "image/webp")
    storage.delete(key)  # what retention and erasure do: the object disappears for the app
    assert not storage.exists(key)
    version = storage.internal().list_object_versions(Bucket=LOCKED_BUCKET, Prefix=key)["Versions"][0]
    with pytest.raises(ClientError) as e:
        storage.internal().delete_object(Bucket=LOCKED_BUCKET, Key=key, VersionId=version["VersionId"])
    assert e.value.response["Error"]["Code"] in ("AccessDenied", "InvalidRequest")  # AWS / MinIO
    assert storage.internal().list_object_versions(Bucket=LOCKED_BUCKET, Prefix=key)["Versions"]


def test_lock_until_follows_the_prefixes(monkeypatch):
    now = datetime(2026, 12, 4, tzinfo=UTC)
    monkeypatch.setattr(settings, "s3_lock_days", 30)
    monkeypatch.setattr(settings, "s3_lock_prefixes", ("files/",))
    assert storage.lock_until("files/a.webp", now) == now + timedelta(days=30)
    assert storage.lock_until("raw/a", now) is None
    assert storage.lock_until("photos/a.webp", now) is None
    monkeypatch.setattr(settings, "s3_lock_days", 0)
    assert storage.lock_until("files/a.webp", now) is None


def test_production_requires_the_lock(monkeypatch):
    s = Settings()
    monkeypatch.setattr(s, "app_env", "production")
    monkeypatch.setattr(s, "s3_lock_days", 0)
    assert LOCK_MESSAGE in check_production_settings(s)
    monkeypatch.setattr(s, "s3_lock_days", 30)
    monkeypatch.setattr(s, "s3_lock_prefixes", ("files/",))
    assert LOCK_MESSAGE not in check_production_settings(s)


def test_empty_keys_mean_the_task_role(monkeypatch):
    """On AWS S3_ACCESS_KEY_ID is empty: boto3 must get None (default credential chain), never ""."""
    seen = {}
    monkeypatch.setattr(storage.boto3, "client", lambda *a, **kw: seen.update(kw) or object())
    monkeypatch.setattr(settings, "s3_access_key_id", "")
    monkeypatch.setattr(settings, "s3_secret_access_key", "")
    storage._client("https://s3.ap-south-1.amazonaws.com")
    assert seen["aws_access_key_id"] is None and seen["aws_secret_access_key"] is None
