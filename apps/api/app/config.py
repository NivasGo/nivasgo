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


settings = Settings()
