# Go-live configuration: every environment variable, per service

Each external service has a **simulated** dev adapter and a real adapter, chosen by environment
variables. Nothing here is stored in the database. Put values in the deployment's secret store
(never in git). How to obtain each provider account: `docs/runbooks/credentials-and-setup.md`.
The API refuses to start in production while dev secrets or simulated adapters remain
(`app/config.py: check_production_settings`). The admin **Integrations** page (phase 8) shows each
service as configured / simulated / failing, from `integration_events`.

Legend: **S** secret (secret store only) · **P** plain config · **B** exposed to browsers (not secret).

## API (`apps/api`)

### Core

| Variable                                  | Kind | Production value            | Notes                                                                                                                                                                                                                                                                                                                                                                        |
| ----------------------------------------- | ---- | --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `APP_ENV`                                 | P    | `production`                | **Required, no default**: API, worker, jobs and scripts refuse to start unless it is development/test/staging/production. `development` mirrors SMS/WhatsApp into Mailpit; `test` for CI.                                                                                                                                                                                    |
| `DATABASE_URL`                            | S    | `postgresql://…`            | Postgres 16 + PostGIS 3. Also run `ALTER DATABASE … SET nivasgo.environment = 'production'`.                                                                                                                                                                                                                                                                                 |
| `MIGRATION_DATABASE_URL`                  | S    | `postgresql://…`            | The migration login `nivasgo_migrator` (schema owner, never a superuser, never the RDS master), used only by the deploy: migrations and `scripts.db_login_roles`. Its own random password; the db-setup task creates it once per database. `DATABASE_URL` is then the least-privilege user (`nivasgo_api_login` or `nivasgo_worker_login`, docs/runbooks/database-roles.md). |
| `DB_POOL_MAX`                             | P    | `10`                        | Most connections one API task holds (its pool). See "Database connections" below for the budget.                                                                                                                                                                                                                                                                             |
| `DB_POOL_TIMEOUT_SECONDS`                 | P    | `10`                        | How long a request waits for a pooled connection before it gets 503 `service_busy` (Retry-After: 5).                                                                                                                                                                                                                                                                         |
| `DB_ALERT_PERCENT`                        | P    | `80`                        | `ops_event` (and the CloudWatch alarm) when a pool, or the whole database, is this full.                                                                                                                                                                                                                                                                                     |
| `APP_SECRET`                              | S    | 64+ random chars            | HMAC for OTPs, rate limits, cursors, recovery codes. `python -c "import secrets;print(secrets.token_urlsafe(64))"`                                                                                                                                                                                                                                                           |
| `TRUSTED_PROXY_CIDRS`                     | P    | VPC + Cloudflare ranges     | Client IP for rate limits: X-Forwarded-For is believed only from these networks (Terraform sets it). Production refuses an empty list or `0.0.0.0/0`.                                                                                                                                                                                                                        |
| `TURNSTILE_SECRET_KEY`                    | S    | Cloudflare Turnstile secret | Checks the bot test on Contact us, the grievance form, the app waitlist, and (TURNSTILE_AUTH) sign-up, login and guest requests. Dev/CI default: Cloudflare's always-pass test secret; production refuses test keys.                                                                                                                                                         |
| `APP_WAITLIST_UNCONFIRMED_DAYS`           | P    | `7`                         | Unconfirmed owner-app waitlist entries are deleted after this.                                                                                                                                                                                                                                                                                                               |
| `VACANCY_REMIND_DAYS`                     | P    | `5`                         | Days without a bed confirmation before owners and wardens get the WhatsApp reminder (`availability.weekly_check`). Must be below `VACANCY_FRESH_DAYS`.                                                                                                                                                                                                                       |
| `VACANCY_FRESH_DAYS`                      | P    | `7`                         | From this many days, people searching see "Availability may be out of date" and the page does not state availability (`availability.out_of_date` reminder).                                                                                                                                                                                                                  |
| `VACANCY_HIDE_DAYS`                       | P    | `14`                        | From this many days, the listing leaves search results until someone confirms (`availability.hidden` reminder). Must be above `VACANCY_FRESH_DAYS`; startup refuses another order.                                                                                                                                                                                           |
| `TERMS_VERSION`, `PRIVACY_NOTICE_VERSION` | P    | e.g. `2027-01`              | Recorded on every account; legal review first.                                                                                                                                                                                                                                                                                                                               |

### Auth (ADR 0013; rotation: `secrets-and-keys.md`)

| Variable                                                | Kind | Production value                              |
| ------------------------------------------------------- | ---- | --------------------------------------------- |
| `JWT_KEYS`                                              | S    | `kid:secret[,kid:secret]`, secrets ≥ 32 chars |
| `TOTP_ENCRYPTION_KEY`                                   | S    | 32 random bytes, base64                       |
| `ACCESS_TOKEN_TTL_SECONDS`                              | P    | `900`                                         |
| `REFRESH_TOKEN_TTL_DAYS`                                | P    | `30`                                          |
| `PRIVILEGED_REFRESH_TTL_HOURS`                          | P    | `12`                                          |
| `PRIVILEGED_IDLE_TIMEOUT_SECONDS`                       | P    | `1800`                                        |
| `OTP_REQUEST_PER_IP_HOURLY`, `OTP_VERIFY_PER_IP_HOURLY` | P    | `30`, `60`                                    |

### Files: AWS S3 ap-south-1 (ADR 0014, ADR 0030)

Terraform sets all of these on AWS (`infra/terraform/modules/app/config.tf`); nothing here is a secret.

| Variable                                                         | Kind | Production value                                                                           |
| ---------------------------------------------------------------- | ---- | ------------------------------------------------------------------------------------------ |
| `S3_ENDPOINT_URL`                                                | P    | `https://s3.ap-south-1.amazonaws.com`                                                      |
| `S3_PUBLIC_ENDPOINT_URL`                                         | P    | same (browsers PUT to it)                                                                  |
| `S3_REGION`                                                      | P    | `ap-south-1` (`ap-south-2` only if ADR 0030's alternative is chosen)                       |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`                       | P    | **empty** on AWS: the ECS task role is used. Keys only for local MinIO.                    |
| `S3_PRIVATE_BUCKET` / `S3_MEDIA_BUCKET`                          | P    | `nivasgo-private` / `nivasgo-media` (Terraform outputs `s3_buckets`)                       |
| `S3_LOCK_DAYS`                                                   | P    | `29` (staging `7`): Object Lock GOVERNANCE retention on `files/`; production refuses < 1   |
| `S3_LOCK_PREFIXES`                                               | P    | `files/` (production refuses a list without it; never add `raw/`, `photos/` or `masters/`) |
| `MEDIA_PUBLIC_BASE_URL`                                          | P    | `https://media.<domain>` (CloudFront distribution on the media bucket)                     |
| `S3_AUTO_CREATE_BUCKET`                                          | P    | `false`                                                                                    |
| `ID_DOCUMENT_RETENTION_DAYS`, `RESIDENT_REGISTER_RETENTION_DAYS` | P    | `90`, `1095` (pending legal review)                                                        |
| `SUPPORT_TICKET_RETENTION_DAYS`                                  | O    | `365`: closed support tickets are deleted after this (pending legal review)                |

### Messaging (ADR 0015)

| Variable                                                                    | Kind | Values                                                                                                                                                                              |
| --------------------------------------------------------------------------- | ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SMS_ADAPTER`                                                               | P    | `log` (dev) · `mailpit` (staging inbox) · `msg91` · `gupshup`                                                                                                                       |
| `MSG91_AUTH_KEY`                                                            | S    | MSG91 → API → Auth key (header `authkey`)                                                                                                                                           |
| `MSG91_TEMPLATE_MAP`                                                        | P    | JSON `{"<DLT template id>": "<MSG91 template id>"}`. In the MSG91 panel each template carries the DLT template id and sender id; name its variables `var1`, `var2`, … in DLT order. |
| `GUPSHUP_USER_ID`, `GUPSHUP_PASSWORD`                                       | S    | Gupshup Enterprise SMS account (DLT entity, header and templates registered with Gupshup)                                                                                           |
| `DLT_ENTITY_ID`                                                             | P    | TRAI DLT Principal Entity ID                                                                                                                                                        |
| `SMS_SENDER_HEADER`                                                         | P    | 6-letter header, e.g. `NIVSGO`                                                                                                                                                      |
| `WHATSAPP_ADAPTER`                                                          | P    | `log` · `mailpit` (staging inbox) · `cloud_api`                                                                                                                                     |
| `WA_PHONE_NUMBER_ID`                                                        | P    | Meta phone number id                                                                                                                                                                |
| `WA_ACCESS_TOKEN`                                                           | S    | System-user token, `whatsapp_business_messaging`                                                                                                                                    |
| `WA_APP_SECRET`                                                             | S    | Verifies webhook signatures                                                                                                                                                         |
| `WA_VERIFY_TOKEN`                                                           | S    | Webhook verification token you choose                                                                                                                                               |
| `EMAIL_ADAPTER`                                                             | P    | `smtp` (Mailpit locally) · `ses`                                                                                                                                                    |
| `SES_REGION`                                                                | P    | `ap-south-1`                                                                                                                                                                        |
| `SES_CONFIGURATION_SET`                                                     | P    | Terraform sets it (`modules/ses/events.tf`): configuration set whose SNS destination reports Send/Delivery/Bounce/Complaint/Reject; then run the infra task `ses-events-subscribe`  |
| `SES_SNS_TOPIC_ARNS`                                                        | P    | Terraform sets it: the SES events topic, the only one `/webhooks/ses` accepts                                                                                                       |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USERNAME`, `SMTP_PASSWORD`, `SMTP_STARTTLS` | S/P  | Only with `EMAIL_ADAPTER=smtp` (e.g. SES SMTP)                                                                                                                                      |
| `EMAIL_FROM`                                                                | P    | `NivasGo <no-reply@<domain>>`                                                                                                                                                       |
| `PUSH_ADAPTER`                                                              | P    | `log` · `fcm`                                                                                                                                                                       |
| `FCM_CREDENTIALS_JSON`                                                      | S    | Firebase service-account key JSON on one line (SSM SecureString); needed with `PUSH_ADAPTER=fcm`; steps in android-release.md                                                       |
| `FCM_PROJECT_ID`                                                            | P    | Only if the JSON has no `project_id`; also lets one key serve another project                                                                                                       |
| `NOTIFICATION_PROVIDER_IDS`                                                 | P    | JSON: `{"auth.otp/sms_dlt/en": "<DLT template id>", …}` (catalog ids marked PLACEHOLDER)                                                                                            |

**DMARC reports (open):** the Terraform variable `dmarc_rua` (`modules/ses`) stays empty for now, so the DMARC record
is `v=DMARC1; p=none` with no reporting address. Decided 2026-12-20: set it only once nivasgo.com has its own
mailbox (e.g. `dmarc@nivasgo.com`; not a personal Gmail), then apply QA/PROD and, after a few weeks of clean
reports, move `dmarc_policy` from `none` to `quarantine`.

### Visits & bookings (phase 4, `app/requests.py`)

| Variable                | Kind | Default | Notes                                                                               |
| ----------------------- | ---- | ------- | ----------------------------------------------------------------------------------- |
| `MAX_OPEN_REQUESTS`     | P    | `5`     | Open visits + bookings per tenant                                                   |
| `REQUEST_RESPOND_HOURS` | P    | `12`    | Owner must reply; then the request expires (visits: also 30 min before the slot)    |
| `BOOKING_HOLD_HOURS`    | P    | `24`    | Default hold for the booking amount; an owner can choose 12–48 h (Payment settings) |

Message templates to register (all in English and Telugu, text in `app/notifications/catalog.py`):
SMS DLT templates and WhatsApp templates for `visit.requested`, `visit.time_accepted`,
`visit.cancelled`, `visit.confirmed`, `visit.new_time_proposed`, `visit.declined`, `visit.expired`,
`booking.requested`, `booking.accepted`, `booking.declined`, `booking.confirmed`, `booking.cancelled`,
`booking.expired`, `booking.hold_released` (28 SMS + 28 WhatsApp; ids via `NOTIFICATION_PROVIDER_IDS`).
The WhatsApp `booking.requested` template needs **two quick-reply buttons** ("Accept", "Decline"):
NivasGo sends a signed payload per button; the webhook answers a tap with a link to the console at that request
(Accept sheet or decline reasons open) and never accepts or declines by itself (owner/warden only; ADR 0017,
2026-12-08). The template text and buttons are unchanged by that, so nothing needs re-registering; the reply is a
session message inside the 24-hour window the tap opens.
**Owner alerts (2026-12-08).** A new visit or booking request goes to the owner by push (app signed in), verified
email and WhatsApp, each with the way to reply; SMS is only the fallback (WhatsApp failed, or no app and no verified
email). The `booking.requested` SMS now has a link variable: a **draft** DLT text to register before go-live
(docs/INDIA_DLT_TEMPLATE_INVENTORY.md 3.1c; replaces the old no-link text if that was ever submitted). Nothing else
needs re-registering.
Until a template id is set, that channel fails and the message falls back to the next channel
(SMS → WhatsApp → email); if every channel fails it is recorded as undeliverable.

**Accounts (ADR 0022).** Register: DLT + WhatsApp `account.phone_changed`,
`account.password_changed` and `account.password_set` (en, te; SMS only reaches an account with no verified
email and no app); the login OTP DLT template again (its
text now says 10 minutes). Email only, through SES (no registration; check the sender domain is
verified): `account.verify_email`, `account.exists`, `account.password_reset`, `account.login_cooldown`,
`account.email_changed`, `account.password_changed`, `account.password_set`. The tenant updates `visit.confirmed`,
`visit.new_time_proposed`, `visit.declined`, `visit.expired`, `booking.accepted`, `booking.declined`,
`booking.confirmed`, `booking.cancelled` and `booking.expired` now end with "Details: {link}": register them
again with the URL variable (DLT needs the domain whitelisted for URLs in SMS). `WEB_BASE_URL` must be the
https web domain (request links, verify-email and reset-password links use it).

**Authority access (ADR 0023).** Register DLT + WhatsApp `authority.access_notice` (en, te; to hostel
owners when an authority views their residents under an approved request); email goes through SES.
`admin.authority_org_created` and `admin.authority_officer_added` are email only (SES; to the other
platform admins). Organisations and officers are created in the admin console (Authority organisations).

| Variable                  | Kind | Default         | Meaning                                                                                                  |
| ------------------------- | ---- | --------------- | -------------------------------------------------------------------------------------------------------- |
| `AUTHORITY_EMAIL_DOMAINS` | P    | `gov.in,nic.in` | Officers need a verified email on one of these domains (suffix match: `gov.in` covers `tspolice.gov.in`) |

| Variable                       | Kind | Default | Meaning                                                                                          |
| ------------------------------ | ---- | ------- | ------------------------------------------------------------------------------------------------ |
| `ARGON2_TIME_COST`             | P    | `3`     | argon2id passes. Tune with `python -m scripts.tune_argon2` to ~100–250 ms.                       |
| `ARGON2_MEMORY_KIB`            | P    | `65536` | argon2id memory (KiB). Old hashes are upgraded at the next login.                                |
| `ARGON2_PARALLELISM`           | P    | `4`     | argon2id lanes                                                                                   |
| `PASSWORD_LOGIN_PER_IP_HOURLY` | P    | `60`    | Mobile/email + password attempts per IP per hour (plus 5 failures per number/email, then 15 min) |
| `PASSWORD_LOGIN_PER_ID_HOURLY` | P    | `20`    | Password attempts per mobile number or email per hour                                            |
| `SMS_COST_PAISE`               | P    | `25`    | Cost of one SMS in paise, for the admin "SMS per day" counter (₹0.25)                            |

### Maps & geocoding (phase 3, `app/integrations/maps.py`)

| Variable        | Kind | Values                                                                                                 |
| --------------- | ---- | ------------------------------------------------------------------------------------------------------ |
| `MAPS_PROVIDER` | P    | `simulated` (default: our localities/landmarks only) · `google` · `ola` · `mappls` · `none`            |
| `MAPS_API_KEY`  | S    | Server key for the chosen vendor. Without it the adapter degrades to `none` and logs `not_configured`. |

Use **one vendor for both** the API and the browser map (`MAPS_PROVIDER` on the web app): Google's and
Mappls' terms do not allow their results on another vendor's map. Provider coordinates are used for
one search and never stored (Google allows caching lat/lng for at most 30 days).

How to obtain:

- **Google**: Cloud project → enable _Places API (New)_ and _Geocoding API_ (server key, restricted
  by IP to the API) and _Maps JavaScript API_ (browser key, restricted by HTTP referrer to our
  domains). Billing account required (paid; confirm before enabling).
  **Set up (19 Dec 2026):** Google Cloud project `nivasgo`, on the same billing account as SaaradhiGo. Only
  these APIs are on: Places API (New), Geocoding, Maps JavaScript, plus API Keys and Billing Budgets for
  managing it. Keys: `nivasgo-qa-server` (Places + Geocoding, QA box IP only) and `nivasgo-web` (Maps
  JavaScript; `https://qa.nivasgo.com/*`, `https://nivasgo.com/*`, `https://www.nivasgo.com/*`). Budget
  "NivasGo monthly", ₹2,000, alerts at 50/90/100% and forecast 100%. QA gets the keys through the infra task
  `maps-keys` (from the `infra` environment secrets `MAPS_SERVER_KEY` / `MAPS_BROWSER_KEY`, deleted after
  use). PROD needs its own server key restricted to the PROD box IP.
- **Ola Maps**: account at maps.olakrutrim.com → project → API key. **VERIFY** with a live key the
  JSON shape of `/places/v1/autocomplete`, `/details` and `/geocode` (docs did not show it); the
  adapter expects Google-style `predictions[] / result.geometry.location`.
- **Mappls (MapmyIndia)**: developer.mappls.com → static access token. **VERIFY** the place-detail
  call that turns an eLoc into coordinates (`/search/address/place-detail`) and that `Circle`
  radius is in metres. "Powered by Mappls" must stay visible.

Without any provider the site still works: search box suggestions come from our own localities,
landmarks and listing names; "Near me" picks the nearest locality in the browser; the map view
shows locality-level pins on a plain plan.

### Malware scanning, security events, tracing (ADR 0026, ADR 0033 "Malware scanning")

| Variable                             | Kind | Value / notes                                                                                                                                                 |
| ------------------------------------ | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `MALWARE_SCANNER`                    | P    | `guardduty` (QA and PROD; set by `deploy/compose.<env>.yml`, the code default) · `clamav` (kept as an option) · `simulated` (local/CI; production refuses it) |
| `SCAN_RESULT_TIMEOUT_MINUTES`        | P    | default `60`: an upload with no GuardDuty verdict tag this long after upload ends as scan "failed" (never usable; the owner sees why)                         |
| `CLAMAV_HOST`, `CLAMAV_PORT`         | P    | only with `MALWARE_SCANNER=clamav`: default `localhost`, `3310`                                                                                               |
| `CLAMAV_TIMEOUT_SECONDS`             | P    | only with `clamav`: default `60`                                                                                                                              |
| `SCAN_SIGNATURES_MAX_AGE_HOURS`      | P    | only with `clamav`: default `48`: older signatures show as `signatures_stale` on the admin Integrations page                                                  |
| `SECURITY_EVENTS_PER_KEY_PER_MINUTE` | P    | default `10` security-event log lines per person per minute; the rest are counted                                                                             |
| `KNOWN_DEVICE_DAYS`                  | P    | default `90`: a device unseen this long counts as new again ("New device logged in")                                                                          |
| `OTEL_EXPORTER_OTLP_ENDPOINT`        | P    | empty = tracing off. An OTLP/HTTP collector (e.g. an ADOT sidecar); spans carry no personal data (`app/tracing.py`)                                           |
| `OTEL_SERVICE_NAME`                  | P    | default `nivasgo-api`; sampling via the standard `OTEL_TRACES_SAMPLER`, `OTEL_TRACES_SAMPLER_ARG`                                                             |

### Payments (phase 6, `app/integrations/payments.py`, ADR 0019)

| Variable                          | Kind | Values                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| --------------------------------- | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `PAYMENTS_PROVIDER`               | P    | `razorpay` (Route, default choice) · `cashfree` (Easy Split) · `none` · `simulated` (dev/test only; refused in production, and in staging unless `ALLOW_SIMULATED_PAYMENTS=true`)                                                                                                                                                                                                                                                                                                                      |
| `TOTP_REQUIRED`                   | P    | `true` (default). `false` only on local/QA (development, test, staging): no authenticator step for admin, support, finance, police or enrolled operators; admin shows "Authenticator off (QA)". Production refuses to start with `false`                                                                                                                                                                                                                                                               |
| `MOBILE_LOGIN_ENABLED`            | P    | `false` (default) until DLT is approved (ADR 0036 §2). `true` turns on mobile login (code and mobile + password), mobile sign-up, the phone password reset, "Confirm it's you" by SMS and guest SMS codes; off, the API answers `mobile_login_off` and web/app hide them. The admin console never signs in by mobile                                                                                                                                                                                   |
| `TURNSTILE_AUTH`                  | P    | `true` (default). Cloudflare Turnstile on sign-up, password login (web and admin) and guest requests; the phone app is exempt (no widget), and since `client` is sent by the caller a bot can claim to be the app: a known gap until app attestation (Play Integrity / App Attest). The real site key must list the admin hostname too. `false` only on the local Docker stack and the e2e stack (no Cloudflare needed); web and admin read it too and then show no widget. Production refuses `false` |
| `SEED_DEMO_PASSWORD`              | —    | Local and CI only: the demo accounts' password for the seed and `scripts.bootstrap` (`.local/demo-password.txt` locally, generated per CI run). Never set on QA or PROD; production refuses to start with it                                                                                                                                                                                                                                                                                           |
| `ALLOW_SIMULATED_PAYMENTS`        | P    | `true` only on a staging that deliberately uses the simulated gateway; unset elsewhere (refused in production)                                                                                                                                                                                                                                                                                                                                                                                         |
| `RAZORPAY_KEY_ID`                 | P    | Key id (`rzp_live_…`); also sent to the browser checkout                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `RAZORPAY_KEY_SECRET`             | S    | Key secret (orders, refunds, checkout signature)                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `RAZORPAY_WEBHOOK_SECRET`         | S    | Secret set on the webhook in the Razorpay dashboard                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `CASHFREE_APP_ID`                 | P    | App id                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `CASHFREE_SECRET_KEY`             | S    | Secret key (API calls and webhook signature)                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `CASHFREE_ENV`                    | P    | `production` (refused otherwise in production) · `sandbox`                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `PAYMENTS_SIMULATED_SECRET`       | S    | Dev/test only: signs simulated webhooks                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `GATEWAY_FEE_BPS`                 | P    | Gateway fee in basis points (default `200` = 2%); with the two below gives the fee example in Payment settings                                                                                                                                                                                                                                                                                                                                                                                         |
| `GATEWAY_TRANSFER_FEE_BPS`        | P    | Transfer (split) fee in basis points (default `25`); real transfers use the fee the gateway reports                                                                                                                                                                                                                                                                                                                                                                                                    |
| `GATEWAY_FEE_GST_BPS`             | P    | GST on the gateway fees in basis points (default `1800` = 18%)                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `BOOKING_TRANSFER_HOLD_DAYS`      | P    | Booking-amount transfers are held until move-in, at most the move-in date plus these days (default `3`), never over 40 days (ADR 0034 D6)                                                                                                                                                                                                                                                                                                                                                              |
| `TEST_CLOCK`                      | P    | `true` only on local/QA: the app clock can run ahead (`python -m jobs.test_clock`). Production refuses to start with it                                                                                                                                                                                                                                                                                                                                                                                |
| `WEB_BASE_URL`                    | P    | `https://<web domain>`: pay links in SMS/WhatsApp and the gateway return URL (`/payment/<reference>`)                                                                                                                                                                                                                                                                                                                                                                                                  |
| `PAY_LINK_DAYS`                   | P    | Days a rent pay link stays valid (default 7)                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `BOOKING_REFUND_ON_TENANT_CANCEL` | P    | `full` (default) · `none`: refund the booking amount when the tenant cancels a confirmed booking                                                                                                                                                                                                                                                                                                                                                                                                       |

Money never touches a NivasGo account: every order carries a **transfer** (Razorpay Route) or a
**split** (Cashfree) to the operator's account at the gateway, and refunds reverse that transfer.
Operators are linked by finance/admin with `PUT /v1/admin/operators/{id}/payment-account`
(account id from the gateway after the operator's KYC; bank details stay with the gateway).
The platform fee is **off** (`GET/PUT /v1/admin/platform-fee`, max 10%).

How to obtain and set up:

- **Razorpay** (paid: per-transaction fees; confirm before going live): activate the account →
  enable **Route** → create a linked account per operator (KYC + bank) → note `acc_…` → link it in
  NivasGo. Webhook: `https://api.<domain>/webhooks/razorpay`, events `payment.captured`,
  `payment.failed`, `order.paid`, `refund.processed`, `refund.failed`, with a secret →
  `RAZORPAY_WEBHOOK_SECRET`. **VERIFY** in test mode: a transfer from a payment settles to the
  linked account; a booking-amount transfer created `on_hold` (no `on_hold_until`) stays held and `PATCH /transfers/{id}`
  `{"on_hold": false}` releases it; a full refund with `reverse_all` takes back a held transfer first (and what
  happens to the transfer if that refund fails); `X-Razorpay-Event-Id` is present (ADR 0034 D6).
- **Cashfree** (paid; confirm): PG account → enable **Easy Split** → add a vendor per operator →
  vendor id → link it in NivasGo. Webhook (API version 2023-08-01): `https://api.<domain>/webhooks/cashfree`.
  Easy Split settings: vendor **Defer by days = 40** (booking amounts are held until move-in; Cashfree's
  limit is 45; every split waits for NivasGo to set it payable). **VERIFY** in sandbox: the split after payment;
  the settlement-eligibility date API (`PUT /api/v2/easy-split/orders/{order}/settlement-eligibility/vendors/{vendor}`,
  host `test.cashfree.com` in the sandbox) makes a deferred split payable now;
  `refund_splits` recovers the vendor's held share;
  webhook signature = base64 HMAC-SHA256(timestamp + raw body, secret key).
- **Messages**: `rent.payment_link`, `payment.receipt` and `payment.refund` need DLT and WhatsApp
  template registration (en, te), like every other template (`NOTIFICATION_PROVIDER_IDS`). Pay by UPI adds
  `upi.added`, `upi.checked`, `upi.check_failed` and `upi.changed` (SMS `PLACEHOLDER-DLT-UPI_*`, WhatsApp
  `PLACEHOLDER_upi_*_v1`); none of them carries a UPI ID.

The worker reconciles every 5 minutes: it asks the gateway about orders still open after 5 minutes
(missed webhooks), expires stale orders and links, and retries refunds that did not reach the gateway.

### Owner subscriptions (`app/billing.py`, ADR 0031)

| Variable                  | Kind | Values                                                                                                |
| ------------------------- | ---- | ----------------------------------------------------------------------------------------------------- |
| `NIVASGO_GSTIN`           | P    | NivasGo's GSTIN, printed on owners' GST invoices (empty locally; required before the first real bill) |
| `NIVASGO_GST_STATE`       | P    | State of NivasGo's GST registration (default `Telangana`): same state → CGST + SGST, else IGST        |
| `NIVASGO_LEGAL_NAME`      | P    | Legal name on invoices (default `NivasGo`)                                                            |
| `SUBSCRIPTION_SAC`        | P    | SAC code on invoices (default `998315`; to be confirmed by our CA)                                    |
| `SUBSCRIPTION_GST_BPS`    | P    | GST rate in basis points (default `1800` = 18%)                                                       |
| `SUBSCRIPTION_GRACE_DAYS` | P    | Days an unpaid bill waits before the owner moves to Free (default `7`)                                |

Plan payments use `PAYMENTS_PROVIDER`: only `simulated` takes payments today. A real subscription product
(UPI AutoPay / card mandates) is a go-live item and needs Srini's OK as a paid service.

## Database connections

Every process has a fixed connection limit, and the sum must stay under 80% of the database's
`max_connections` (RDS sets it from the instance memory: about 400 on `db.t4g.medium`, about 800 on
`db.m7g.large`; check with `SHOW max_connections`).

| Process                  | Connections each                                                                              |
| ------------------------ | --------------------------------------------------------------------------------------------- |
| API task                 | `DB_POOL_MAX` (pool) + up to `DB_POOL_MAX` short side connections (payments' gateway records) |
| Worker                   | 2 (the loop and the upload-scan thread)                                                       |
| Scheduled job, migration | 1 each, while it runs                                                                         |

Budget: `api_autoscaling.max_capacity × 2 × DB_POOL_MAX + worker tasks × 2 + 5 ≤ 0.8 × max_connections`.
Production example (8 API tasks at most, pool 10, one worker): 160 + 2 + 5 = 167, inside 0.8 × 400.

Alarms (`infra/terraform/modules/app/alarms.tf`, e-mail via SNS):

- `ops-db_pool_high`: an API task's pool is 80% used, or requests waited for a connection (those got
  503 `service_busy`). Raise `DB_POOL_MAX` if the budget allows, or add API tasks.
- `ops-db_connections_high`: the database as a whole is at 80% of `max_connections` (the worker checks
  every minute). Lower `DB_POOL_MAX` or the API's max tasks, or move to a larger instance class.

Connections name their process (`application_name`: `nivasgo-api`, `nivasgo-worker`, `nivasgo-worker-scan`), so
`SELECT application_name, count(*) FROM pg_stat_activity GROUP BY 1` shows who holds them.

## Web (`apps/web`) and admin (`apps/admin`)

| Variable                                                           | App             | Kind | Production value                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------------------------------------------------------ | --------------- | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `API_URL`                                                          | web, admin      | P    | Internal URL of the API                                                                                                                                                                                                                                                                                                                                                              |
| `ORIGIN_SHARED_SECRET`                                             | web, admin, api | S    | 48+ random characters, the same value as the Cloudflare Transform Rule (Terraform `origin_shared_secret`). Requests without `X-Origin-Auth: <value>` get 403 (web/admin except `/healthz`, API except `/v1/health`); only then is `CF-Connecting-IP` believed. Web and admin send it on their own API calls. Production and staging refuse to start without it (web, admin and API). |
| `CLIENT_IP_SOURCE`                                                 | web, admin      | O    | Unset (default) with Cloudflare, or in dev/CI where no visitor IP is forwarded. `forwarded` only when another proxy in front appends to X-Forwarded-For: then the right-most address outside `TRUSTED_PROXY_CIDRS` is the visitor.                                                                                                                                                   |
| `COOKIE_SECURE`                                                    | web, admin      | P    | unset (Secure cookies)                                                                                                                                                                                                                                                                                                                                                               |
| `MAPS_PROVIDER`                                                    | web             | P    | same vendor as the API's `MAPS_PROVIDER` (browser map; allowed in the CSP)                                                                                                                                                                                                                                                                                                           |
| `MAPS_BROWSER_KEY`                                                 | web             | P    | browser key restricted to our domains (sent to browsers; never the API's server `MAPS_API_KEY`)                                                                                                                                                                                                                                                                                      |
| `ANDROID_CERT_SHA256`                                              | web             | P    | SHA-256 fingerprint(s) of the Play app signing key (comma-separated); serves `/.well-known/assetlinks.json` (ADR 0024)                                                                                                                                                                                                                                                               |
| `APPLE_TEAM_ID`                                                    | web             | P    | Apple team id (10 characters); serves `/.well-known/apple-app-site-association` (ADR 0024)                                                                                                                                                                                                                                                                                           |
| `S3_PUBLIC_ENDPOINT_URL`                                           | web, admin      | P    | Storage origin browsers use for presigned URLs (same value as the API); allowed in the CSP (docs/security/headers.md)                                                                                                                                                                                                                                                                |
| `MEDIA_PUBLIC_BASE_URL`                                            | web, admin      | P    | Public photo CDN (same value as the API); allowed in the CSP                                                                                                                                                                                                                                                                                                                         |
| `SITE_URL`                                                         | web, admin      | P    | The app's own `https://` URL: CSP `upgrade-insecure-requests`; on web also canonical URLs, JSON-LD, sitemap                                                                                                                                                                                                                                                                          |
| `APP_ENV`                                                          | web             | P    | `production` (with an https `SITE_URL`) lets robots.txt allow indexing; anything else: `Disallow: /`                                                                                                                                                                                                                                                                                 |
| `WEB_BASE_URL`                                                     | admin           | P    | The public web app's `https://` URL (links from admin to listings)                                                                                                                                                                                                                                                                                                                   |
| `TERMS_VERSION`, `PRIVACY_NOTICE_VERSION`                          | web             | P    | Same values as the API: the version shown on the legal pages is the one sign-up records                                                                                                                                                                                                                                                                                              |
| `LEGAL_REVIEWED`                                                   | web             | P    | `true` only after counsel signs off the legal pages (removes the draft notice)                                                                                                                                                                                                                                                                                                       |
| `GRIEVANCE_OFFICER_NAME`, `_EMAIL`, `_PHONE`, `_ADDRESS`, `_HOURS` | web             | P    | The Grievance officer shown on `/legal/grievance` (IT Rules 2021, DPDP Act)                                                                                                                                                                                                                                                                                                          |
| `SUPPORT_PHONE`, `SUPPORT_WHATSAPP`, `SUPPORT_HOURS`               | web, api        | P    | "Call or WhatsApp" on `/contact`; `SUPPORT_PHONE` also the owner's "Call NivasGo support" button (API); unset = "Coming soon" (never a placeholder number).                                                                                                                                                                                                                          |
| `EMERGENCY_NUMBER`, `WOMEN_HELPLINE`                               | web             | P    | Emergency numbers on `/safety` (defaults 112 and 181). **Srini confirms before launch.**                                                                                                                                                                                                                                                                                             |
| `OWNER_PRICING_NOTE`                                               | web             | O    | A pricing announcement on `/owners/pricing`; unset = "No charge while we launch". Never a price invented elsewhere.                                                                                                                                                                                                                                                                  |
| `TURNSTILE_SITE_KEY`                                               | web             | P    | Cloudflare Turnstile site key for our domains, web and admin (same widget as `TURNSTILE_SECRET_KEY`); unset = the always-pass test key. Allowed in the CSP.                                                                                                                                                                                                                          |

## Mobile (`apps/mobile`)

| Variable               | Kind | Value                                                                                                                                 |
| ---------------------- | ---- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `EXPO_PUBLIC_API_URL`  | B    | `https://api.<domain>` (dev: your PC's LAN IP)                                                                                        |
| `EXPO_PUBLIC_WEB_URL`  | B    | `https://<domain>` (owner sign-up continues to "List your PG" on the web)                                                             |
| `GOOGLE_SERVICES_FILE` | B    | Path of Firebase's `google-services.json` (never committed): `scripts/android-release.mjs` sets it from `.local/google-services.json` |
| `APP_VARIANT`          | B    | Set by `eas.json`: `development`, `preview` or `production`                                                                           |

Builds: local prebuild + Gradle via `scripts/android-release.mjs` (no Expo/EAS account; docs/runbooks/android-release.md).
App id `com.nivasgo.app` on Android and iOS (variants add `.preview` / `.dev`). After the first Play upload, copy
the **App signing key** SHA-256 from Play Console → Test and release → App integrity into `ANDROID_CERT_SHA256` on
the web (add the upload key's SHA-256 too, comma-separated, so sideloaded builds also open links); the Apple team id
goes to `APPLE_TEAM_ID`. Push (Android):
Firebase Cloud Messaging directly, no Expo push service: `google-services.json` for the build and
`FCM_CREDENTIALS_JSON` on the API (docs/runbooks/android-release.md, "Push notifications"). iOS push (APNs) is not built.

## Cloudflare origin header

Behind Cloudflare, the web and admin servers trust `CF-Connecting-IP` only on requests that carry Cloudflare's
secret header; anything else gets 403. The API does the same (`apps/api/app/origin.py`), and web/admin add the
header to their own calls to it. This matters wherever the host's own address is reachable (Railway's
`*.up.railway.app` domain, an ALB's DNS name).

1. Make a value: `openssl rand -base64 48`.
2. Put it in `ORIGIN_SHARED_SECRET` for web, admin and the API in every environment of the zone (Secrets Manager
   key `ORIGIN_SHARED_SECRET` of `nivasgo/<env>/{api,worker,web,admin}` on AWS; a sealed variable on Railway).
3. Cloudflare Transform Rule (Rules → Transform Rules → Modify request header), zone-wide: set
   `X-Origin-Auth` to the value on every request. Terraform does this in production:
   `TF_VAR_origin_shared_secret=<value> tofu apply` (module `edge`, ruleset `origin_auth`).
4. Check: `curl -sI https://<origin-host>/login` → 403; through Cloudflare → 200; `/healthz` → 200 both ways.
   API: `curl -s https://<api-origin-host>/v1/public/cities` → 403; `/v1/health` → 200.
5. To rotate: set the new value in the rule and the apps at the same time (a few seconds of 403s), or briefly
   accept both by deploying the apps first with the new value only after the rule changes.

## Checklist before launch

Tick each item in the launch PR, with who checked it and when. Items marked **(counsel)** need the
lawyer's written OK; **(account)** means an account or paid plan someone must create.

**Infrastructure and configuration**

0. **Launch plan** (`docs/runbooks/launch-plan.md`): production was created 3–4 weeks before launch and its
   dress rehearsal (deploy, restore drill, smoke, test-mode payment, authority flow, reset) is ticked in
   that file, with the drill log written. Gateway keys switched from test to live mode.
1. Terraform applied for production from `infra/terraform/envs/production` (README there); the plan was
   reviewed by a second person. Database login users created (`docs/runbooks/database-roles.md`).
   **Data residency (ADR 0030):** every resource that holds data is in `ap-south-1` (RDS, both S3 buckets,
   Secrets Manager, CloudWatch Logs, backups, SES); only the media CloudFront certificate is in `us-east-1`
   and it holds no data. Cloudflare is DNS, WAF, Turnstile and cache only (no R2, no Workers storage).
   1a. **Storage:** `nivasgo-private` has versioning **Enabled** and Object Lock **Enabled** with no default
   retention (`aws s3api get-object-lock-configuration`); `S3_LOCK_DAYS` is 29 and an upload under
   `files/` in production (dress rehearsal) shows GOVERNANCE retention (`get-object-retention`); the media bucket is not public
   and photos load only through `https://media.<domain>` (CloudFront).
   1b. **Logs (CERT-In):** every CloudWatch log group of the environment has 180-day retention or more
   (`aws logs describe-log-groups` shows `retentionInDays` ≥ 180 for every group; Terraform validation refuses less).
2. Every **S** variable set in AWS Secrets Manager (no `.env` file anywhere; the startup check passes in
   staging and production, including the database-role and WhatsApp-secret checks).
3. `APP_ENV` is set on every service (API, worker, scheduled jobs); a missing value stops the process.
4. `MAPS_PROVIDER` on the API and on the web app name the same vendor; VERIFY items above done.
5. `SITE_URL` (web, admin) and `WEB_BASE_URL` are the https domains; sitemap submitted in Search Console.
6. Cloudflare: the **Free plan** is enough for launch (decided 2026-12-22): free Turnstile with the **Managed**
   widget on sign-up, login and guest requests, the Free plan's auth rate-limit rule, and the API's own rate limits
   (`apps/api/app/security/ratelimit.py`). Pro (managed WAF, the 60-second rate-limit rules,
   `infra/terraform/README.md`) can be added later if traffic or abuse calls for it. **(account)**
7. **Backups:** a restore drill run on staging from a PITR restore and recorded in
   `docs/runbooks/backup-and-restore.md` (target RPO 15 min, RTO 4 h).
8. **Load test:** the `target` profile passed on staging (`docs/performance/load-test.md`): 200 req/s
   search with p95 < 300 ms.
9. **Smoke test** after the production deploy passed (`.github/workflows/deploy-smoke.yml`,
   `docs/runbooks/deploy-and-smoke.md`).
10. CI fully green on the release commit, including the dependency audit, secret scan and SBOM; the
    cross-spawn audit exceptions (GHSA-ghv9-86vm-4v8m, GHSA-m6qr-m48x-3xhh, GHSA-w3gc-668g-rf8f) in
    `pnpm-workspace.yaml` removed and replaced by an override to 7.1.1+ (due 2026-12-12).

**Messages (register before launch: provider approval takes days)**

11. `python -m scripts.sync_templates` runs on deploy; `NOTIFICATION_PROVIDER_IDS` has no PLACEHOLDER.
    **72 SMS templates** to register on the DLT portal (36 events × en/te) and **76 WhatsApp templates**
    with Meta (38 events × en/te), as listed in `apps/api/app/notifications/catalog.py` (including
    `upload.quarantined` and `account.new_device`). Email (SES) and
    app pushes need no registration. **(account)** DLT entity and header (sender id), WhatsApp Business
    account, SES production access.
    **Last steps once nivasgo.com is live (added 2026-12-22)**

- **SES production access:** ask AWS to move SES (ap-south-2) out of the sandbox once nivasgo.com is live (AWS
  checks the site); until then email goes only to verified addresses. **(account)**
- **Real Turnstile keys:** a Managed widget for nivasgo.com and the admin domain; `TURNSTILE_SITE_KEY` /
  `TURNSTILE_SECRET_KEY` in production replace the test keys (the startup check refuses test keys). **(account)**
- **DMARC mailbox:** later, once nivasgo.com has its own mailbox (see "DMARC reports" above).
- **Production app build:** an Android (and later iOS) build whose `EXPO_PUBLIC_API_URL` is
  `https://nivasgo.com/api` (the QA builds point at QA), same upload key (`docs/runbooks/android-release.md`).

12. A personal-data breach notice template (SMS + WhatsApp + email, en/te) drafted with counsel and
    registered in advance, so it can go out within hours (`docs/runbooks/incident-and-breach.md`).
    **(counsel)**

**Accounts to create (account)**

13. AWS account (organisation, billing alarm, budgets from `docs/ops/aws-cost-estimate.md`), an ACM
    certificate for `media.<domain>` in us-east-1 (CloudFront), Cloudflare (zone; no R2), payment gateway (Razorpay or
    Cashfree, with split settlement / Route enabled), DLT registration, Meta WhatsApp Business, Expo EAS
    plan, Apple Developer Program, Google Play developer account, FCM and APNs keys in EAS.
14. Payments: `PAYMENTS_PROVIDER` is `razorpay` or `cashfree`; webhook URL and secret set at the gateway;
    every operator taking online payments has an **active** payment account; VERIFY items done with a
    test-mode payment, a refund and a replayed webhook.

**People and access**

15. Two different people hold platform_admin (needed for authority approvals), both with TOTP.
16. A Grievance officer appointed and their details set (`GRIEVANCE_OFFICER_*`); the incident roles in
    `docs/runbooks/incident-and-breach.md` filled in. **(counsel)** for the officer's obligations.

**Legal (counsel)**

17. Terms of use, Privacy policy and Refunds pages signed off, then `LEGAL_REVIEWED=true`; if the text
    changes, bump `TERMS_VERSION` / `PRIVACY_NOTICE_VERSION` on the API and web together.
18. Every item marked "to confirm with counsel": the breach notice timelines (Board, people affected,
    CERT-In 6 h), retention periods (ID images 90 days, register 3 years), erasure within 30 days and the
    S3 Object Lock on `files/` (a deleted file's locked copy stays up to `S3_LOCK_DAYS` + 1 days, ADR 0030),
    CERT-In 180-day logs that store hashed rather than raw IP addresses, residents not told of authority access, the governing-law clause.
19. Police register: the register columns and their order (owner console register PDF/CSV,
    `app/routers/owner.py` `resident_register_pdf`) checked against the police **Form A** used in
    Hyderabad and Vijayawada; any difference fixed with the police station.

**Content and apps**

20. Telugu review: every row of `packages/i18n/REVIEW-te.md` (UI strings, WhatsApp replies, notification
    templates, PDF labels, legal pages) reviewed by a native speaker and corrected in the source.
21. Reference data: locality and landmark centroids (migration 011) checked before a locality is
    marketed (fix with a new migration).
22. **Phone check** on real devices, Android and iOS, from store builds:
    - App Links / universal links open `https://<domain>/bookings` in the app.
    - A test push arrives from the admin Integrations page; pushes stop after logout.
    - Lock-screen pushes show generic text only.
    - The owner offline queue sends after the network returns, and is gone after logout.
    - Telugu and 360px-wide screens checked.
23. **Malware scanning (GuardDuty Malware Protection for S3):** the GuardDuty console in ap-south-2 shows
    the `nivasgo-<env>-docs` bucket under Malware Protection for S3 with status **Active** (tagging on, prefixes
    `raw/`, `photos/`, `files/`); the admin Integrations page shows `malware_scan` (adapter `guardduty`) healthy;
    uploading the EICAR test file (inside a PDF) on QA gets the tag `THREATS_FOUND` within a minute, is
    quarantined, the owner is told and the admins get the alert email; a clean PDF opens. No IAM or EventBridge
    error in the plan's status (a missing role permission shows there and as `access_denied` scans).
24. **Security alarms:** the four `security-*` CloudWatch alarms exist and the alarms e-mail subscription is
    confirmed; a test burst of wrong codes on staging trips `security-auth-failures`.
25. **App attestation (Google Play Integrity on Android, Apple App Attest on iOS):** sign-up, login and guest
    requests from the phone app are checked with a platform attestation token, because the app is exempt from
    Turnstile (no widget) and a caller can claim `client=app`. Accepted for QA only: do not launch without it.
    Done when a request that claims to be the app without a valid token is refused, and the real app (Play
    Store and App Store builds) passes. Needs a Play Console / Apple Developer setup **(account)**.

## Hindi (hi)

Hindi is a third language (migration 085, `packages/i18n/src/hi.ts`, `apps/api/app/notifications/catalog_hi.py`).
Before announcing it:

- A native speaker reviews `packages/i18n/REVIEW-hi.md` (every string is a draft) and corrections go into the source files.
- SMS (DLT) and WhatsApp templates have no Hindi (except the consent code): a Hindi reader gets the whole message in English
  (`notify()` falls back per message, so a chain never mixes languages). Register Hindi DLT / Meta templates, then add rows.
- PDFs: the resident register, rent roll, receipt and invoice have Hindi (`apps/api/app/pdf_text.py`, Noto Sans
  Devanagari in the API image); the other PDFs (settlement, income & expenses, authority exports) are English / Telugu.
- Fonts: Noto Sans Devanagari (OFL, self-hosted, `packages/ui-tokens/fonts/`) for Hindi on web, admin and the app.
- Move-in consent can be asked in Hindi; the Hindi privacy notice is a draft for native and legal review
  (`docs/legal/counsel-review.md`), and `resident.consent_code` needs its Hindi DLT / Meta registration.
- Help articles, legal pages and place names (`name_te`) have no Hindi and show English.
