"""Settings from environment variables. Defaults are for local development only. Every process (API,
worker, jobs, scripts) calls `require_startup_settings` first: APP_ENV must be set explicitly, and
production/staging refuse dev secrets and dev adapters (see `check_startup_settings`)."""
import ipaddress
import os
from dataclasses import dataclass, field
from pathlib import Path

# India's date everywhere (CLAUDE.md "Formats": IST). libpq sends PGTZ as the session TimeZone on every connection
# this process opens (API pool, worker, jobs, scripts, tests), so SQL's current_date, now()::date, date_trunc and
# to_char use India's calendar, not the server's UTC. Without it, 00:00-05:30 IST was still "yesterday" in SQL.
DB_TIMEZONE = "Asia/Kolkata"
os.environ["PGTZ"] = DB_TIMEZONE


def _env(name: str, default: str = "") -> str:
    return os.getenv(name, default)


def _int(name: str, default: int) -> int:
    return int(os.getenv(name, str(default)))


def _cidrs(value: str) -> tuple[ipaddress.IPv4Network | ipaddress.IPv6Network, ...]:
    return tuple(ipaddress.ip_network(c.strip(), strict=False) for c in value.split(",") if c.strip())


def _bool(name: str, default: bool) -> bool:
    return os.getenv(name, str(default)).lower() in ("1", "true", "yes")


DEV_SECRET = "dev-only-change-me"
APP_ENVS = ("development", "test", "staging", "production")


@dataclass
class Settings:
    # --- core -------------------------------------------------------------------------------
    database_url: str = field(default_factory=lambda: _env("DATABASE_URL", "postgresql://postgres@localhost:5432/nivasgo"))
    # The schema owner, used only by app.migrate (docs/adr/0025). Empty: DATABASE_URL (local development).
    migration_database_url: str = field(default_factory=lambda: _env("MIGRATION_DATABASE_URL"))
    # Connection limits per process (docs/runbooks/go-live-config.md, "Database connections"): the API's pool
    # holds at most DB_POOL_MAX; a request waits DB_POOL_TIMEOUT_SECONDS for one, then gets 503. An ops_event
    # is logged (and alarmed) when a pool, or the database as a whole, is at DB_ALERT_PERCENT or more.
    db_pool_max: int = field(default_factory=lambda: _int("DB_POOL_MAX", 10))
    db_pool_timeout_seconds: int = field(default_factory=lambda: _int("DB_POOL_TIMEOUT_SECONDS", 10))
    db_alert_percent: int = field(default_factory=lambda: _int("DB_ALERT_PERCENT", 80))
    # "development" | "test" | "staging" | "production". No default: every process refuses to start
    # without it, so a forgotten variable can never make a server behave like a dev machine.
    app_env: str = field(default_factory=lambda: _env("APP_ENV"))
    # HMAC key for cursors and OTP hashing (pepper). Long random string in production.
    app_secret: str = field(default_factory=lambda: _env("APP_SECRET", DEV_SECRET))
    # Behind Cloudflare/a load balancer: trust CF-Connecting-IP / X-Forwarded-For for client IPs.
    # Client IP for rate limits (app/auth.py: client_ip). X-Forwarded-For is believed only when the request
    # comes from one of these networks (our web/admin servers, the load balancer, Cloudflare), comma-separated
    # CIDRs. Empty: every request is keyed by its socket address.
    trusted_proxy_cidrs: tuple[ipaddress.IPv4Network | ipaddress.IPv6Network, ...] = field(
        default_factory=lambda: _cidrs(_env("TRUSTED_PROXY_CIDRS")))
    # Cloudflare adds X-Origin-Auth with this value; when set, the API answers 403 without it (app/origin.py).
    # Empty = no check (local dev, tests). The API refuses to start without it in staging and production.
    origin_shared_secret: str = field(default_factory=lambda: _env("ORIGIN_SHARED_SECRET", ""))
    # "off": no Cloudflare in front (the AWS boxes, docs/adr/0033), so the origin-secret check does not apply.
    # Caddy then sets X-Forwarded-For itself and TRUSTED_PROXY_CIDRS lists its network. Anything else = on.
    origin_check: str = field(default_factory=lambda: _env("ORIGIN_CHECK", "on").lower())

    # --- product ----------------------------------------------------------------------------
    # Availability freshness, in days since beds were last confirmed (or a move-in/move-out):
    # REMIND: the owner gets a WhatsApp reminder; FRESH: past it tenants see "Availability may be out of date";
    # HIDE: the listing leaves search results until someone confirms. Must be REMIND < FRESH < HIDE.
    vacancy_remind_days: int = field(default_factory=lambda: _int("VACANCY_REMIND_DAYS", 5))
    vacancy_fresh_days: int = field(default_factory=lambda: _int("VACANCY_FRESH_DAYS", 7))
    vacancy_hide_days: int = field(default_factory=lambda: _int("VACANCY_HIDE_DAYS", 14))
    privacy_notice_version: str = field(default_factory=lambda: _env("PRIVACY_NOTICE_VERSION", "2026-11-v1"))
    terms_version: str = field(default_factory=lambda: _env("TERMS_VERSION", "2026-11-v1"))

    # --- auth (docs/adr/0013) ------------------------------------------------------------------
    # "kid:secret,kid:secret" — the FIRST key signs; all keys verify (rotation, see runbook).
    jwt_keys: str = field(default_factory=lambda: _env("JWT_KEYS", f"dev1:{DEV_SECRET}-jwt-signing-key-0001"))
    jwt_issuer: str = "nivasgo-api"
    access_token_ttl_seconds: int = field(default_factory=lambda: _int("ACCESS_TOKEN_TTL_SECONDS", 15 * 60))
    refresh_token_ttl_days: int = field(default_factory=lambda: _int("REFRESH_TOKEN_TTL_DAYS", 30))
    # Platform roles (and authority_user): shorter absolute lifetime + idle timeout + mandatory TOTP.
    privileged_refresh_ttl_hours: int = field(default_factory=lambda: _int("PRIVILEGED_REFRESH_TTL_HOURS", 12))
    privileged_idle_timeout_seconds: int = field(
        default_factory=lambda: _int("PRIVILEGED_IDLE_TIMEOUT_SECONDS", 30 * 60))
    # 32 bytes, base64. Encrypts TOTP secrets at rest (they must be recoverable, so not hashed).
    totp_encryption_key: str = field(
        default_factory=lambda: _env("TOTP_ENCRYPTION_KEY", "ZGV2LW9ubHktdG90cC1rZXktMzItYnl0ZXMtbG9uZyE="))
    otp_ttl_seconds: int = 600
    otp_max_attempts: int = 5
    otp_length: int = 6
    # Rate limits: (max events, window seconds)
    otp_request_per_phone: tuple[int, int] = (3, 15 * 60)
    otp_request_per_phone_daily: tuple[int, int] = (10, 24 * 3600)
    otp_request_per_ip: tuple[int, int] = field(default_factory=lambda: (_int("OTP_REQUEST_PER_IP_HOURLY", 30), 3600))
    otp_verify_per_ip: tuple[int, int] = field(default_factory=lambda: (_int("OTP_VERIFY_PER_IP_HOURLY", 60), 3600))
    # Email + password login (docs/adr/0022). argon2id parameters: tune to ~100-250 ms per hash on the
    # API box with `python -m scripts.tune_argon2`. Older hashes are replaced at the next login.
    argon2_time_cost: int = field(default_factory=lambda: _int("ARGON2_TIME_COST", 3))
    argon2_memory_kib: int = field(default_factory=lambda: _int("ARGON2_MEMORY_KIB", 65536))
    argon2_parallelism: int = field(default_factory=lambda: _int("ARGON2_PARALLELISM", 4))
    password_login_per_ip: tuple[int, int] = field(
        default_factory=lambda: (_int("PASSWORD_LOGIN_PER_IP_HOURLY", 60), 3600))
    # Per mobile number or email, on top of the per-IP limit (the cool-down below counts only failures).
    password_login_per_identifier: tuple[int, int] = field(
        default_factory=lambda: (_int("PASSWORD_LOGIN_PER_ID_HOURLY", 20), 3600))
    password_failures_before_cooldown: int = 5
    password_cooldown_seconds: int = 15 * 60
    password_reset_ttl_seconds: int = 30 * 60
    password_reset_per_email: tuple[int, int] = (3, 3600)
    # Authority officers (docs/adr/0023): granting authority_user needs a verified email on one of these
    # domains (suffix match: "gov.in" covers "tspolice.gov.in"). Comma-separated.
    authority_email_domains: tuple[str, ...] = field(default_factory=lambda: tuple(
        d.strip().lower().lstrip(".") for d in _env("AUTHORITY_EMAIL_DOMAINS", "gov.in,nic.in").split(",")
        if d.strip()))

    # --- object storage (docs/adr/0012, 0014) ----------------------------------------------------
    s3_endpoint_url: str = field(default_factory=lambda: _env("S3_ENDPOINT_URL"))
    # Endpoint used inside presigned URLs (what browsers/phones can reach). Defaults to the above.
    s3_public_endpoint_url: str = field(
        default_factory=lambda: _env("S3_PUBLIC_ENDPOINT_URL") or _env("S3_ENDPOINT_URL"))
    s3_region: str = field(default_factory=lambda: _env("S3_REGION", "auto"))
    # Static keys for MinIO locally. Empty on AWS: the ECS task role's credentials are used (docs/adr/0030).
    s3_access_key_id: str = field(default_factory=lambda: _env("S3_ACCESS_KEY_ID"))
    s3_secret_access_key: str = field(default_factory=lambda: _env("S3_SECRET_ACCESS_KEY"))
    # S3 Object Lock (docs/adr/0030): objects written under these private-bucket prefixes are retained in
    # GOVERNANCE mode for S3_LOCK_DAYS (a delete only hides them until then). 0 = off (local MinIO buckets
    # have no Object Lock). Raw uploads and photos are never locked: their deletes must take effect.
    s3_lock_days: int = field(default_factory=lambda: _int("S3_LOCK_DAYS", 0))
    s3_lock_prefixes: tuple[str, ...] = field(default_factory=lambda: tuple(
        p.strip() for p in _env("S3_LOCK_PREFIXES", "files/").split(",") if p.strip()))
    # Private: raw uploads, documents, IDs, CCTV. Media: approved WebP photos only, public via CDN.
    s3_private_bucket: str = field(
        default_factory=lambda: _env("S3_DOCS_BUCKET") or _env("S3_PRIVATE_BUCKET", "nivasgo-private"))
    s3_media_bucket: str = field(default_factory=lambda: _env("S3_MEDIA_BUCKET", "nivasgo-media"))
    # Where browsers load approved photos: the CloudFront domain on AWS (MEDIA_CDN_URL), MinIO locally.
    # pg_dump and WAL-G backups (deploy/): the app never touches it; listed so one schema names every bucket.
    s3_backups_bucket: str = field(default_factory=lambda: _env("S3_BACKUPS_BUCKET"))
    # Widths in pixels of the resized WebP copies of every photo: thumb, card, full (app/photos.py).
    photo_widths: tuple[int, ...] = field(default_factory=lambda: tuple(
        int(w) for w in _env("PHOTO_WIDTHS", "320,720,1600").split(",") if w.strip()))
    media_public_base_url: str = field(default_factory=lambda: _env("MEDIA_CDN_URL") or _env(
        "MEDIA_PUBLIC_BASE_URL", "http://localhost:9100/nivasgo-media"))
    # Local dev only: create buckets (and make media public-read). Never set in staging/production.
    s3_auto_create_bucket: bool = field(default_factory=lambda: _bool("S3_AUTO_CREATE_BUCKET", False))
    private_get_ttl_seconds: int = 300  # presigned GET for private files: 5 minutes max

    # --- retention (pending legal review; see docs/runbooks) -----------------------------------
    id_document_retention_days: int = field(default_factory=lambda: _int("ID_DOCUMENT_RETENTION_DAYS", 90))
    resident_register_retention_days: int = field(
        default_factory=lambda: _int("RESIDENT_REGISTER_RETENTION_DAYS", 3 * 365))
    support_ticket_retention_days: int = field(
        default_factory=lambda: _int("SUPPORT_TICKET_RETENTION_DAYS", 365))
    # Cloudflare Turnstile on the forms anyone can send (app/integrations/turnstile.py). The default is Cloudflare's
    # "always passes" test secret, for dev and CI; production refuses the test secrets.
    turnstile_secret_key: str = field(
        default_factory=lambda: _env("TURNSTILE_SECRET_KEY", "1x0000000000000000000000000000000AA"))
    # NivasGo support's phone (E.164 or a 10-digit Indian number), the owner's "Call NivasGo support" button; unset =
    # the button opens the contact page instead. Same variable as the web's /contact page.
    support_phone: str = field(default_factory=lambda: _env("SUPPORT_PHONE"))
    # "Tell me when it's ready" sends a launch notice only to confirmed entries; unconfirmed ones go after this.
    app_waitlist_unconfirmed_days: int = field(default_factory=lambda: _int("APP_WAITLIST_UNCONFIRMED_DAYS", 7))

    # --- visits & bookings (app/requests.py) --------------------------------------------------
    max_open_requests: int = field(default_factory=lambda: _int("MAX_OPEN_REQUESTS", 5))
    request_respond_hours: int = field(default_factory=lambda: _int("REQUEST_RESPOND_HOURS", 12))
    booking_hold_hours: int = field(default_factory=lambda: _int("BOOKING_HOLD_HOURS", 24))

    # --- maps & geocoding (app/integrations/maps.py) -------------------------------------------
    # simulated (our localities/landmarks only) | google | ola | mappls | none. Same vendor as the
    # web map (MAPS_PROVIDER on the web app). Without a key the real adapters degrade to "none".
    maps_provider: str = field(default_factory=lambda: _env("MAPS_PROVIDER", "simulated"))
    maps_api_key: str = field(default_factory=lambda: _env("MAPS_API_KEY"))

    # --- notifications (docs/adr/0015) ---------------------------------------------------------
    # Adapters per channel. "log" everywhere by default; nothing calls a real provider locally.
    sms_adapter: str = field(default_factory=lambda: _env("SMS_ADAPTER", "log"))
    whatsapp_adapter: str = field(default_factory=lambda: _env("WHATSAPP_ADAPTER", "log"))
    email_adapter: str = field(default_factory=lambda: _env("EMAIL_ADAPTER", "smtp"))
    push_adapter: str = field(default_factory=lambda: _env("PUSH_ADAPTER", "log"))
    smtp_host: str = field(default_factory=lambda: _env("SMTP_HOST", "localhost"))
    smtp_port: int = field(default_factory=lambda: _int("SMTP_PORT", 1025))
    smtp_username: str = field(default_factory=lambda: _env("SMTP_USERNAME"))
    smtp_password: str = field(default_factory=lambda: _env("SMTP_PASSWORD"))
    smtp_starttls: bool = field(default_factory=lambda: _bool("SMTP_STARTTLS", False))
    email_from: str = field(default_factory=lambda: _env("EMAIL_FROM", "NivasGo <no-reply@nivasgo.local>"))
    ses_region: str = field(default_factory=lambda: _env("SES_REGION", "ap-south-2"))
    ses_configuration_set: str = field(default_factory=lambda: _env("SES_CONFIGURATION_SET"))
    # SNS topic ARNs allowed to post SES bounce/complaint notifications.
    ses_sns_topic_arns: str = field(default_factory=lambda: _env("SES_SNS_TOPIC_ARNS"))
    # QA "log + allowlist" mode (staging only, ignored elsewhere): messages go to the real provider only when the
    # recipient is on these lists (comma-separated; +91 numbers and e-mail addresses); everything else is logged
    # as "not sent: not on the allowlist" and marked sent, so testers never message real people.
    notify_allowlist_mode: str = field(default_factory=lambda: _env("NOTIFY_ALLOWLIST_MODE", "off").lower())
    notify_allowlist_phones: tuple[str, ...] = field(default_factory=lambda: tuple(
        p.replace(" ", "") for p in _env("NOTIFY_ALLOWLIST_PHONES").split(",") if p.strip()))
    notify_allowlist_emails: tuple[str, ...] = field(default_factory=lambda: tuple(
        e.strip().lower() for e in _env("NOTIFY_ALLOWLIST_EMAILS").split(",") if e.strip()))
    # SMS gateways (SMS_ADAPTER=msg91 | gupshup). docs/runbooks/go-live-config.md
    msg91_auth_key: str = field(default_factory=lambda: _env("MSG91_AUTH_KEY"))
    msg91_template_map: str = field(default_factory=lambda: _env("MSG91_TEMPLATE_MAP"))
    gupshup_user_id: str = field(default_factory=lambda: _env("GUPSHUP_USER_ID"))
    gupshup_password: str = field(default_factory=lambda: _env("GUPSHUP_PASSWORD"))
    dlt_entity_id: str = field(default_factory=lambda: _env("DLT_ENTITY_ID", "PLACEHOLDER-DLT-ENTITY"))
    sms_sender_header: str = field(default_factory=lambda: _env("SMS_SENDER_HEADER", "NIVSGO"))
    # WhatsApp Cloud API (Meta): webhook verification, signature check, sender credentials.
    wa_verify_token: str = field(default_factory=lambda: _env("WA_VERIFY_TOKEN", "change-me"))
    wa_app_secret: str = field(default_factory=lambda: _env("WA_APP_SECRET", "change-me"))
    wa_phone_number_id: str = field(default_factory=lambda: _env("WA_PHONE_NUMBER_ID"))
    wa_access_token: str = field(default_factory=lambda: _env("WA_ACCESS_TOKEN"))
    fcm_credentials_json: str = field(default_factory=lambda: _env("FCM_CREDENTIALS_JSON"))  # secret: service account
    fcm_project_id: str = field(default_factory=lambda: _env("FCM_PROJECT_ID"))

    # --- malware scanning (docs/adr/0026, app/scanning.py) ---------------------------------------
    # guardduty (reads the GuardDutyMalwareScanStatus tag that GuardDuty Malware Protection for S3 writes; QA and
    # PROD) | clamav (clamd over TCP; kept as an option) | simulated (local/CI: writes the same tag itself on MinIO,
    # THREATS_FOUND only for the EICAR test string, then reads it like guardduty; refused in production).
    malware_scanner: str = field(default_factory=lambda: _env("MALWARE_SCANNER", "guardduty"))
    # guardduty/simulated: a file with no verdict tag this long after upload ends as scan "failed" (never usable).
    scan_result_timeout_minutes: int = field(default_factory=lambda: int(_env("SCAN_RESULT_TIMEOUT_MINUTES") or 60))
    clamav_host: str = field(default_factory=lambda: _env("CLAMAV_HOST", "localhost"))
    clamav_port: int = field(default_factory=lambda: _int("CLAMAV_PORT", 3310))
    clamav_timeout_seconds: int = field(default_factory=lambda: _int("CLAMAV_TIMEOUT_SECONDS", 60))
    # Signatures older than this are reported to the Integrations page and the logs (freshclam runs daily).
    scan_signatures_max_age_hours: int = field(default_factory=lambda: _int("SCAN_SIGNATURES_MAX_AGE_HOURS", 48))

    # --- security events and new-device notices (app/security/events.py, app/devices.py) --------
    # At most this many security-event log lines per key per minute; the rest are counted, not written.
    security_events_per_key_per_minute: int = field(
        default_factory=lambda: _int("SECURITY_EVENTS_PER_KEY_PER_MINUTE", 10))
    # A device not seen for this long counts as new again.
    # What one SMS costs us, in paise, for the admin "SMS per day" counter (DLT route; 25 = ₹0.25).
    sms_cost_paise: int = field(default_factory=lambda: _int("SMS_COST_PAISE", 25))
    known_device_days: int = field(default_factory=lambda: _int("KNOWN_DEVICE_DAYS", 90))

    # --- tracing (OpenTelemetry). Off unless an endpoint is set. ------------------------------------
    otel_exporter_otlp_endpoint: str = field(default_factory=lambda: _env("OTEL_EXPORTER_OTLP_ENDPOINT"))
    otel_service_name: str = field(default_factory=lambda: _env("OTEL_SERVICE_NAME", "nivasgo-api"))

    # --- payments (docs/adr/0019, app/integrations/payments.py) ---------------------------------
    # simulated (dev checkout page) | razorpay (Route) | cashfree (Easy Split) | none
    payments_provider: str = field(default_factory=lambda: _env("PAYMENTS_PROVIDER", "simulated"))
    razorpay_key_id: str = field(default_factory=lambda: _env("RAZORPAY_KEY_ID"))
    razorpay_key_secret: str = field(default_factory=lambda: _env("RAZORPAY_KEY_SECRET"))
    razorpay_webhook_secret: str = field(default_factory=lambda: _env("RAZORPAY_WEBHOOK_SECRET"))
    cashfree_app_id: str = field(default_factory=lambda: _env("CASHFREE_APP_ID"))
    cashfree_secret_key: str = field(default_factory=lambda: _env("CASHFREE_SECRET_KEY"))
    cashfree_env: str = field(default_factory=lambda: _env("CASHFREE_ENV", "sandbox"))  # sandbox | production
    # The simulated gateway is refused in production, and in staging unless this is set to true.
    allow_simulated_payments: bool = field(default_factory=lambda: _bool("ALLOW_SIMULATED_PAYMENTS", False))
    # Signs the simulated gateway's webhooks (dev/test only; refused in production).
    payments_simulated_secret: str = field(default_factory=lambda: _env("PAYMENTS_SIMULATED_SECRET", DEV_SECRET))
    # The gateway's published rates (basis points; ADR 0034 §3), for the fee the owner is shown before switching
    # Online payment on ("about ₹53 on ₹2,000") and for the simulated gateway's fee. The fee actually deducted from a
    # transfer is always the one the gateway reports. GST on the fee: GATEWAY_FEE_GST_BPS (18%).
    gateway_fee_bps: int = field(default_factory=lambda: _int("GATEWAY_FEE_BPS", 200))
    gateway_transfer_fee_bps: int = field(default_factory=lambda: _int("GATEWAY_TRANSFER_FEE_BPS", 25))
    gateway_fee_gst_bps: int = field(default_factory=lambda: _int("GATEWAY_FEE_GST_BPS", 1800))
    # A booking amount's transfer is held until move-in, at the latest the booking's move-in date plus these days, and
    # never more than 40 days after payment (Cashfree defers a vendor settlement 45 days at most). ADR 0034 D6.
    booking_transfer_hold_days: int = field(default_factory=lambda: _int("BOOKING_TRANSFER_HOLD_DAYS", 3))
    # Test clock (local and QA only): the app's clock may run ahead of real time (app/clock.py; table test_clock) so
    # reminders, escalations and expiries can be shown on screen. Production refuses it.
    test_clock: bool = field(default_factory=lambda: _bool("TEST_CLOCK", False))
    # Public web address used in pay links and gateway return URLs.
    web_base_url: str = field(default_factory=lambda: _env("WEB_BASE_URL", "http://localhost:3100"))
    pay_link_days: int = field(default_factory=lambda: _int("PAY_LINK_DAYS", 7))
    # When a tenant cancels a paid (confirmed) booking: refund the booking amount in full, or not.
    # Authenticator (TOTP) for platform, authority and enrolled operator roles. false only for local and QA
    # (development, test, staging): seeded admin/support/finance/police logins then work with a password or
    # mobile code alone and the admin console shows "Authenticator off (QA)". Production refuses false.
    totp_required: bool = field(default_factory=lambda: _bool("TOTP_REQUIRED", True))
    # Everything that needs an SMS (docs/adr/0036 §2): mobile login (code and mobile + password), mobile sign-up, the
    # phone password reset, "Confirm it's you" by SMS code and guest SMS codes. Off until DLT is approved: the API
    # answers 403 mobile_login_off and web and app hide those screens (GET /v1/auth/options). The admin console never
    # signs in by mobile, whatever this says.
    mobile_login_enabled: bool = field(default_factory=lambda: _bool("MOBILE_LOGIN_ENABLED", False))
    # Cloudflare Turnstile on sign-up, password login and guest requests from the web site and admin console
    # (app/integrations/turnstile.py: check_auth). The phone app is exempt (no widget there). Local dev and the e2e
    # stack turn it off so they work without Cloudflare; production refuses false.
    turnstile_auth: bool = field(default_factory=lambda: _bool("TURNSTILE_AUTH", True))
    booking_refund_on_tenant_cancel: str = field(
        default_factory=lambda: _env("BOOKING_REFUND_ON_TENANT_CANCEL", "full"))

    # --- owner plans and NivasGo's GST invoices (docs/adr/0031) ----------------------------------------
    # NivasGo's own GSTIN and state (place of supply decides CGST+SGST or IGST). Empty GSTIN: the invoice
    # says "GSTIN: applied for" (local and QA). SAC for the subscription service: confirm with the CA.
    nivasgo_gstin: str = field(default_factory=lambda: _env("NIVASGO_GSTIN"))
    nivasgo_gst_state: str = field(default_factory=lambda: _env("NIVASGO_GST_STATE", "Telangana"))
    nivasgo_legal_name: str = field(default_factory=lambda: _env("NIVASGO_LEGAL_NAME", "NivasGo"))
    subscription_sac: str = field(default_factory=lambda: _env("SUBSCRIPTION_SAC", "998315"))
    subscription_gst_bps: int = field(default_factory=lambda: _int("SUBSCRIPTION_GST_BPS", 1800))
    subscription_grace_days: int = field(default_factory=lambda: _int("SUBSCRIPTION_GRACE_DAYS", 7))

    @property
    def allowlist_active(self) -> bool:
        return self.app_env == "staging" and self.notify_allowlist_mode == "on"

    @property
    def origin_check_enabled(self) -> bool:
        return self.origin_check != "off" and bool(self.origin_shared_secret)

    @property
    def is_production(self) -> bool:
        return self.app_env == "production"

    @property
    def dev_mirror_to_mailpit(self) -> bool:
        """Copy SMS/WhatsApp/push messages into Mailpit so developers can read OTPs.
        ONLY in development; never in test/staging/production."""
        return self.app_env == "development"


settings = Settings()


def check_startup_settings(s: Settings = settings) -> list[str]:
    """Problems that must stop any process from starting. Empty list = OK."""
    if s.app_env not in APP_ENVS:
        return [f"APP_ENV must be set to one of {', '.join(APP_ENVS)}"
                + (" (it is not set)" if not s.app_env else f" (got {s.app_env[:20]!r})")]
    problems = []
    if s.app_env == "staging" and s.payments_provider == "simulated" and not s.allow_simulated_payments:
        problems.append("PAYMENTS_PROVIDER must not be 'simulated' in staging unless ALLOW_SIMULATED_PAYMENTS=true")
    if s.is_production and s.allow_simulated_payments:
        problems.append("ALLOW_SIMULATED_PAYMENTS must not be set in production")
    if "mailpit" in (s.sms_adapter, s.whatsapp_adapter) and s.app_env not in ("development", "staging"):
        problems.append("SMS_ADAPTER/WHATSAPP_ADAPTER 'mailpit' (staging inbox) is allowed only in development "
                        "or staging")
    if s.is_production and s.test_clock:
        problems.append("TEST_CLOCK must not be set in production")
    if not s.is_production and (s.razorpay_key_id.startswith("rzp_live_") or
                                (s.cashfree_app_id and s.cashfree_env == "production")):
        problems.append("live gateway keys are allowed only in production (use test-mode keys)")
    if s.is_production and not s.totp_required:
        problems.append("TOTP_REQUIRED must be true in production")
    if not 1 <= s.vacancy_remind_days < s.vacancy_fresh_days < s.vacancy_hide_days:
        problems.append("VACANCY_REMIND_DAYS < VACANCY_FRESH_DAYS < VACANCY_HIDE_DAYS is required (days, from 1)")
    return problems + check_production_settings(s)


# Which least-privilege database role each long-running component must use (docs/adr/0025).
DB_ROLE_FOR = {"api": "nivasgo_api", "worker": "nivasgo_worker", "jobs.cleanup": "nivasgo_worker",
               "jobs.vacancy_ping": "nivasgo_worker", "jobs.photo_backfill": "nivasgo_worker"}


def check_database_role(component: str, dsn: str) -> list[str]:
    """In staging and production the API and jobs must connect as a member of their role, never as a
    superuser or the owner of the schema (who could ALTER, DROP or rewrite the append-only tables)."""
    import psycopg  # local: config is imported everywhere, the check runs once at startup

    role = DB_ROLE_FOR.get(component)
    if role is None:
        return []
    with psycopg.connect(dsn, connect_timeout=10) as conn:
        timezone = conn.execute("SELECT current_setting('TimeZone')").fetchone()[0]
        superuser, owns, member = conn.execute(
            """SELECT r.rolsuper,
                      EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tableowner = current_user),
                      EXISTS (SELECT 1 FROM pg_roles WHERE rolname = %s) AND pg_has_role(current_user, %s, 'MEMBER')
               FROM pg_roles r WHERE r.rolname = current_user""", (role, role)).fetchone()
    problems = []
    if timezone != DB_TIMEZONE:
        problems.append(f"database sessions must use TimeZone {DB_TIMEZONE} for {component} (got {timezone})")
    if superuser:
        problems.append(f"DATABASE_URL must not be a superuser for {component}")
    if owns:
        problems.append(f"DATABASE_URL must not own the schema for {component} (use MIGRATION_DATABASE_URL to migrate)")
    if not member:
        problems.append(f"DATABASE_URL must be a member of {role}")
    return problems


ORIGIN_SECRET_MIN_LENGTH = 32


def check_origin_settings(s: Settings = settings) -> list[str]:
    """The API only: behind Cloudflare in staging and production, so the origin check must be on."""
    if s.app_env not in ("staging", "production") or s.origin_check == "off":
        return []
    if not s.origin_shared_secret:
        return ["ORIGIN_SHARED_SECRET must be set (Cloudflare adds it; requests without it get 403)"]
    if len(s.origin_shared_secret) < ORIGIN_SECRET_MIN_LENGTH:
        return [f"ORIGIN_SHARED_SECRET must be at least {ORIGIN_SECRET_MIN_LENGTH} characters"]
    return []


def require_startup_settings(component: str, s: Settings = settings) -> None:
    """Call first thing in every entry point (API, worker, jobs, scripts that touch data)."""
    problems = check_startup_settings(s)
    if component == "api":
        problems += check_origin_settings(s)
    if not problems and s.app_env in ("staging", "production"):
        problems = check_database_role(component, s.database_url)
    if problems:
        raise RuntimeError(f"{component} refusing to start: " + "; ".join(problems))


def check_production_settings(s: Settings = settings) -> list[str]:
    """Problems that must block a production start. Empty list = OK."""
    if not s.is_production:
        return []
    problems = []
    if DEV_SECRET in s.app_secret or len(s.app_secret) < 32:
        problems.append("APP_SECRET must be a long random value")
    if DEV_SECRET in s.jwt_keys:
        problems.append("JWT_KEYS must not use the dev key")
    if any(len(k.partition(":")[2]) < 32 for k in s.jwt_keys.split(",")):
        problems.append("Every JWT key must be at least 32 characters")
    if s.totp_encryption_key == Settings.__dataclass_fields__["totp_encryption_key"].default_factory():  # type: ignore[misc]
        problems.append("TOTP_ENCRYPTION_KEY must be set")
    if s.s3_auto_create_bucket:
        problems.append("S3_AUTO_CREATE_BUCKET must be false")
    if s.s3_lock_days < 1 or "files/" not in s.s3_lock_prefixes:
        problems.append("S3_LOCK_DAYS must be at least 1 and S3_LOCK_PREFIXES must include files/ (Object Lock)")
    if s.turnstile_secret_key.startswith(("1x0000000000", "2x0000000000", "3x0000000000")):
        problems.append("TURNSTILE_SECRET_KEY must be the real secret, not a Cloudflare test key")
    if not s.turnstile_auth:
        problems.append("TURNSTILE_AUTH must be true (the bot check on sign-up, login and guest requests)")
    if not s.trusted_proxy_cidrs:
        problems.append("TRUSTED_PROXY_CIDRS must list the web/admin servers, load balancer and Cloudflare ranges")
    if any(net.prefixlen == 0 for net in s.trusted_proxy_cidrs):
        problems.append("TRUSTED_PROXY_CIDRS must not trust every address")
    if "log" in (s.sms_adapter, s.whatsapp_adapter, s.push_adapter):
        problems.append("Notification adapters must not be 'log' in production")
    if s.email_adapter == "smtp" and "localhost" in s.smtp_host:
        problems.append("Email must not go to a local SMTP server in production")
    if s.payments_provider == "simulated":
        problems.append("PAYMENTS_PROVIDER must not be 'simulated' in production")
    if s.payments_provider == "razorpay" and not (s.razorpay_key_id and s.razorpay_key_secret
                                                  and s.razorpay_webhook_secret):
        problems.append("RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET and RAZORPAY_WEBHOOK_SECRET must be set")
    if s.payments_provider == "cashfree" and not (s.cashfree_app_id and s.cashfree_secret_key):
        problems.append("CASHFREE_APP_ID and CASHFREE_SECRET_KEY must be set")
    if s.payments_provider == "cashfree" and s.cashfree_env != "production":
        problems.append("CASHFREE_ENV must be 'production' in production")
    # The WhatsApp webhook is always reachable: its signature secret and verify token must be real values,
    # or anyone could post messages as an owner's phone (ASVS 2.10.2).
    for name, value in (("WA_APP_SECRET", s.wa_app_secret), ("WA_VERIFY_TOKEN", s.wa_verify_token)):
        if value in ("", "change-me") or len(value) < 16:
            problems.append(f"{name} must be set to a long random value")
    if s.malware_scanner not in ("guardduty", "clamav"):
        problems.append("MALWARE_SCANNER must be 'guardduty' or 'clamav' in production")
    if Path(".env").exists():
        problems.append("No .env file in production: secrets come from AWS Secrets Manager / SSM")
    if not s.web_base_url.startswith("https://"):
        problems.append("WEB_BASE_URL must be the https:// address of the web app")
    if os.environ.get("SEED_DEMO_PASSWORD"):
        problems.append("SEED_DEMO_PASSWORD must not be set in production (local and CI demo accounts only)")
    return problems
