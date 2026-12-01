import os
from dataclasses import dataclass


@dataclass(frozen=True)
class Settings:
    database_url: str = os.getenv("DATABASE_URL", "postgresql://postgres@localhost:5432/nivasgo")
    # WhatsApp Cloud API (Meta) — webhook verification + signature check.
    wa_verify_token: str = os.getenv("WA_VERIFY_TOKEN", "change-me")
    wa_app_secret: str = os.getenv("WA_APP_SECRET", "change-me")
    # Listings older than this are hidden from public search.
    vacancy_fresh_days: int = int(os.getenv("VACANCY_FRESH_DAYS", "7"))
    privacy_notice_version: str = os.getenv("PRIVACY_NOTICE_VERSION", "2026-11-v1")
    # "development" | "staging" | "production". Seed and demo data refuse to run in production.
    app_env: str = os.getenv("APP_ENV", "development")

    # Object storage: Cloudflare R2 in staging/production, MinIO locally. S3 API only.
    s3_endpoint_url: str = os.getenv("S3_ENDPOINT_URL", "")
    # Endpoint used inside presigned URLs (what browsers/phones can reach). Defaults to the above.
    s3_public_endpoint_url: str = os.getenv("S3_PUBLIC_ENDPOINT_URL", "") or os.getenv("S3_ENDPOINT_URL", "")
    s3_region: str = os.getenv("S3_REGION", "auto")
    s3_bucket: str = os.getenv("S3_BUCKET", "nivasgo-dev")
    s3_access_key_id: str = os.getenv("S3_ACCESS_KEY_ID", "")
    s3_secret_access_key: str = os.getenv("S3_SECRET_ACCESS_KEY", "")
    # Local dev only: create the bucket if it is missing. Never set in staging/production.
    s3_auto_create_bucket: bool = os.getenv("S3_AUTO_CREATE_BUCKET", "false").lower() == "true"


settings = Settings()
