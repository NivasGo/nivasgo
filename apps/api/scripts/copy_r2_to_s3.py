"""Copy the files of an existing Cloudflare R2 deployment into the AWS S3 buckets (docs/adr/0033).
WRITTEN, NEVER RUN by the build: Srini runs it once, when moving a running environment to AWS.

    docker run --rm --env-file r2-and-s3.env nivasgo/api:<sha> python -m scripts.copy_r2_to_s3            # dry run
    docker run --rm --env-file r2-and-s3.env nivasgo/api:<sha> python -m scripts.copy_r2_to_s3 --apply    # copy

Environment (a throwaway env file, never committed):
  R2_ENDPOINT_URL, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY   the R2 account (read access is enough)
  R2_PRIVATE_BUCKET, R2_MEDIA_BUCKET                        the old private and media buckets
  S3_REGION, S3_DOCS_BUCKET, S3_MEDIA_BUCKET                the new buckets (credentials: the AWS CLI's usual ones)
  S3_LOCK_DAYS, S3_LOCK_PREFIXES                            as the app: locked prefixes get GOVERNANCE retention

Streams object by object (nothing is stored on disk), skips objects that already exist with the same size, so it
can be run again after a failure. Prints counts and key prefixes only, never file names with personal data
(keys hold none, docs/CLAUDE.md "Files").
"""
import argparse
import os
import sys
from datetime import UTC, datetime, timedelta

import boto3
from botocore.config import Config
from botocore.exceptions import ClientError


def need(name: str) -> str:
    value = os.getenv(name, "")
    if not value:
        sys.exit(f"{name} is not set")
    return value


def copy_bucket(src, dst, src_bucket: str, dst_bucket: str, *, lock_prefixes: tuple[str, ...], lock_days: int,
                apply: bool) -> tuple[int, int, int]:
    copied = skipped = failed = 0
    for page in src.get_paginator("list_objects_v2").paginate(Bucket=src_bucket):
        for obj in page.get("Contents", []):
            key, size = obj["Key"], obj["Size"]
            try:
                try:
                    if dst.head_object(Bucket=dst_bucket, Key=key)["ContentLength"] == size:
                        skipped += 1
                        continue
                except ClientError as e:
                    if e.response.get("Error", {}).get("Code") not in ("404", "NoSuchKey", "NotFound"):
                        raise
                if apply:
                    head = src.head_object(Bucket=src_bucket, Key=key)
                    extra = {"ContentType": head.get("ContentType", "application/octet-stream")}
                    if head.get("CacheControl"):
                        extra["CacheControl"] = head["CacheControl"]
                    if lock_days and key.startswith(lock_prefixes):
                        extra |= {"ObjectLockMode": "GOVERNANCE", "ChecksumAlgorithm": "SHA256",
                                  "ObjectLockRetainUntilDate": datetime.now(UTC) + timedelta(days=lock_days)}
                    body = src.get_object(Bucket=src_bucket, Key=key)["Body"]
                    dst.upload_fileobj(body, dst_bucket, key, ExtraArgs=extra)
                copied += 1
            except Exception as e:  # noqa: BLE001 - keep going; the summary says how many failed
                failed += 1
                print(f"  failed {key.split('/')[0]}/...: {type(e).__name__}")
    return copied, skipped, failed


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--apply", action="store_true", help="copy (default: only count what would be copied)")
    args = ap.parse_args()
    src = boto3.client("s3", endpoint_url=need("R2_ENDPOINT_URL"), region_name="auto",
                       aws_access_key_id=need("R2_ACCESS_KEY_ID"), aws_secret_access_key=need("R2_SECRET_ACCESS_KEY"),
                       config=Config(signature_version="s3v4"))
    dst = boto3.client("s3", region_name=need("S3_REGION"))
    prefixes = tuple(p.strip() for p in os.getenv("S3_LOCK_PREFIXES", "files/").split(",") if p.strip())
    lock_days = int(os.getenv("S3_LOCK_DAYS", "0"))
    mode = "COPY" if args.apply else "DRY RUN"
    for label, s, d, lock in (("docs", "R2_PRIVATE_BUCKET", "S3_DOCS_BUCKET", True),
                              ("media", "R2_MEDIA_BUCKET", "S3_MEDIA_BUCKET", False)):
        done = copy_bucket(src, dst, need(s), need(d), lock_prefixes=prefixes if lock else (),
                           lock_days=lock_days if lock else 0, apply=args.apply)
        print(f"[{mode}] {label}: to copy/copied {done[0]}, already there {done[1]}, failed {done[2]}")


if __name__ == "__main__":
    main()
