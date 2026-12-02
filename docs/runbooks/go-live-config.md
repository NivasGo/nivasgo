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

| Variable                                  | Kind | Production value         | Notes                                                                                                                                                                                                   |
| ----------------------------------------- | ---- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `APP_ENV`                                 | P    | `production`             | **Required, no default**: API, worker, jobs and scripts refuse to start unless it is development/test/staging/production. `development` mirrors SMS/WhatsApp into Mailpit; `test` for CI.               |
| `DATABASE_URL`                            | S    | `postgresql://…`         | Postgres 16 + PostGIS 3. Also run `ALTER DATABASE … SET nivasgo.environment = 'production'`.                                                                                                            |
| `MIGRATION_DATABASE_URL`                  | S    | `postgresql://…`         | The schema owner, used only by `python -m app.migrate` in the deploy. `DATABASE_URL` is then the least-privilege user (`nivasgo_api_login` or `nivasgo_worker_login`, docs/runbooks/database-roles.md). |
| `APP_SECRET`                              | S    | 64+ random chars         | HMAC for OTPs, rate limits, cursors, recovery codes. `python -c "import secrets;print(secrets.token_urlsafe(64))"`                                                                                      |
| `TRUST_PROXY_HEADERS`                     | P    | `true` behind Cloudflare | Client IP for rate limits.                                                                                                                                                                              |
| `VACANCY_FRESH_DAYS`                      | P    | `7`                      | Listings not confirmed within this are hidden from search.                                                                                                                                              |
| `TERMS_VERSION`, `PRIVACY_NOTICE_VERSION` | P    | e.g. `2027-01`           | Recorded on every account; legal review first.                                                                                                                                                          |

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

### Files: Cloudflare R2 (ADR 0014)

| Variable                                                         | Kind | Production value                                          |
| ---------------------------------------------------------------- | ---- | --------------------------------------------------------- |
| `S3_ENDPOINT_URL`                                                | P    | `https://<account-id>.r2.cloudflarestorage.com`           |
| `S3_PUBLIC_ENDPOINT_URL`                                         | P    | same (browsers PUT to it)                                 |
| `S3_REGION`                                                      | P    | `auto`                                                    |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`                       | S    | R2 API token (Object Read & Write, both buckets)          |
| `S3_PRIVATE_BUCKET` / `S3_MEDIA_BUCKET`                          | P    | `nivasgo-private` / `nivasgo-media`                       |
| `MEDIA_PUBLIC_BASE_URL`                                          | P    | `https://media.<domain>` (CDN domain of the media bucket) |
| `S3_AUTO_CREATE_BUCKET`                                          | P    | `false`                                                   |
| `ID_DOCUMENT_RETENTION_DAYS`, `RESIDENT_REGISTER_RETENTION_DAYS` | P    | `90`, `1095` (pending legal review)                       |

### Messaging (ADR 0015)

| Variable                                                                    | Kind | Values                                                                                                                                                                              |
| --------------------------------------------------------------------------- | ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SMS_ADAPTER`                                                               | P    | `log` (dev) · `msg91` · `gupshup`                                                                                                                                                   |
| `MSG91_AUTH_KEY`                                                            | S    | MSG91 → API → Auth key (header `authkey`)                                                                                                                                           |
| `MSG91_TEMPLATE_MAP`                                                        | P    | JSON `{"<DLT template id>": "<MSG91 template id>"}`. In the MSG91 panel each template carries the DLT template id and sender id; name its variables `var1`, `var2`, … in DLT order. |
| `GUPSHUP_USER_ID`, `GUPSHUP_PASSWORD`                                       | S    | Gupshup Enterprise SMS account (DLT entity, header and templates registered with Gupshup)                                                                                           |
| `DLT_ENTITY_ID`                                                             | P    | TRAI DLT Principal Entity ID                                                                                                                                                        |
| `SMS_SENDER_HEADER`                                                         | P    | 6-letter header, e.g. `NIVSGO`                                                                                                                                                      |
| `WHATSAPP_ADAPTER`                                                          | P    | `log` · `cloud_api`                                                                                                                                                                 |
| `WA_PHONE_NUMBER_ID`                                                        | P    | Meta phone number id                                                                                                                                                                |
| `WA_ACCESS_TOKEN`                                                           | S    | System-user token, `whatsapp_business_messaging`                                                                                                                                    |
| `WA_APP_SECRET`                                                             | S    | Verifies webhook signatures                                                                                                                                                         |
| `WA_VERIFY_TOKEN`                                                           | S    | Webhook verification token you choose                                                                                                                                               |
| `EMAIL_ADAPTER`                                                             | P    | `smtp` (Mailpit locally) · `ses`                                                                                                                                                    |
| `SES_REGION`                                                                | P    | `ap-south-1`                                                                                                                                                                        |
| `SES_CONFIGURATION_SET`                                                     | P    | Configuration set with the SNS event destination                                                                                                                                    |
| `SES_SNS_TOPIC_ARNS`                                                        | P    | Comma-separated topic ARNs allowed to post bounces/complaints                                                                                                                       |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USERNAME`, `SMTP_PASSWORD`, `SMTP_STARTTLS` | S/P  | Only with `EMAIL_ADAPTER=smtp` (e.g. SES SMTP)                                                                                                                                      |
| `EMAIL_FROM`                                                                | P    | `NivasGo <no-reply@<domain>>`                                                                                                                                                       |
| `PUSH_ADAPTER`                                                              | P    | `log` · `expo`                                                                                                                                                                      |
| `EXPO_ACCESS_TOKEN`                                                         | S    | Only if Expo "enhanced push security" is on                                                                                                                                         |
| `NOTIFICATION_PROVIDER_IDS`                                                 | P    | JSON: `{"auth.otp/sms_dlt/en": "<DLT template id>", …}` (catalog ids marked PLACEHOLDER)                                                                                            |

### Visits & bookings (phase 4, `app/requests.py`)

| Variable                | Kind | Default | Notes                                                                            |
| ----------------------- | ---- | ------- | -------------------------------------------------------------------------------- |
| `MAX_OPEN_REQUESTS`     | P    | `5`     | Open visits + bookings per tenant                                                |
| `REQUEST_RESPOND_HOURS` | P    | `12`    | Owner must reply; then the request expires (visits: also 30 min before the slot) |
| `BOOKING_HOLD_HOURS`    | P    | `24`    | A held bed waits this long for the booking amount, then is released              |

Message templates to register (all in English and Telugu, text in `app/notifications/catalog.py`):
SMS DLT templates and WhatsApp templates for `visit.requested`, `visit.time_accepted`,
`visit.cancelled`, `visit.confirmed`, `visit.new_time_proposed`, `visit.declined`, `visit.expired`,
`booking.requested`, `booking.accepted`, `booking.declined`, `booking.confirmed`, `booking.cancelled`,
`booking.expired`, `booking.hold_released` (28 SMS + 28 WhatsApp; ids via `NOTIFICATION_PROVIDER_IDS`).
The WhatsApp `booking.requested` template needs **two quick-reply buttons** ("Accept", "Decline"):
NivasGo sends a signed payload per button and the webhook acts on the tap (owner/warden only).
Until a template id is set, that channel fails and the message falls back to the next channel
(SMS → WhatsApp → email); if every channel fails it is recorded as undeliverable.

**Accounts (ADR 0022).** Register: DLT + WhatsApp `account.phone_changed` and
`account.password_changed` (en, te; sent to the account's number); the login OTP DLT template again (its
text now says 10 minutes). Email only, through SES (no registration; check the sender domain is
verified): `account.verify_email`, `account.exists`, `account.password_reset`, `account.login_cooldown`,
`account.email_changed`, `account.password_changed`. The tenant updates `visit.confirmed`,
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

| Variable                       | Kind | Default | Meaning                                                                    |
| ------------------------------ | ---- | ------- | -------------------------------------------------------------------------- |
| `ARGON2_TIME_COST`             | P    | `3`     | argon2id passes. Tune with `python -m scripts.tune_argon2` to ~100–250 ms. |
| `ARGON2_MEMORY_KIB`            | P    | `65536` | argon2id memory (KiB). Old hashes are upgraded at the next login.          |
| `ARGON2_PARALLELISM`           | P    | `4`     | argon2id lanes                                                             |
| `PASSWORD_LOGIN_PER_IP_HOURLY` | P    | `60`    | Email + password attempts per IP per hour (plus 5 per email, then 15 min)  |

### Maps & geocoding (phase 3, `app/integrations/maps.py`)

| Variable        | Kind | Values                                                                                                 |
| --------------- | ---- | ------------------------------------------------------------------------------------------------------ |
| `MAPS_PROVIDER` | P    | `simulated` (default: our localities/landmarks only) · `google` · `ola` · `mappls` · `none`            |
| `MAPS_API_KEY`  | S    | Server key for the chosen vendor. Without it the adapter degrades to `none` and logs `not_configured`. |

Use **one vendor for both** the API and the browser map (`NEXT_PUBLIC_MAPS_PROVIDER`): Google's and
Mappls' terms do not allow their results on another vendor's map. Provider coordinates are used for
one search and never stored (Google allows caching lat/lng for at most 30 days).

How to obtain:

- **Google**: Cloud project → enable _Places API (New)_ and _Geocoding API_ (server key, restricted
  by IP to the API) and _Maps JavaScript API_ (browser key, restricted by HTTP referrer to our
  domains). Billing account required (paid; confirm before enabling).
- **Ola Maps**: account at maps.olakrutrim.com → project → API key. **VERIFY** with a live key the
  JSON shape of `/places/v1/autocomplete`, `/details` and `/geocode` (docs did not show it); the
  adapter expects Google-style `predictions[] / result.geometry.location`.
- **Mappls (MapmyIndia)**: developer.mappls.com → static access token. **VERIFY** the place-detail
  call that turns an eLoc into coordinates (`/search/address/place-detail`) and that `Circle`
  radius is in metres. "Powered by Mappls" must stay visible.

Without any provider the site still works: search box suggestions come from our own localities,
landmarks and listing names; "Near me" picks the nearest locality in the browser; the map view
shows locality-level pins on a plain plan.

### Payments (phase 6, `app/integrations/payments.py`, ADR 0019)

| Variable                          | Kind | Values                                                                                                                                                                            |
| --------------------------------- | ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PAYMENTS_PROVIDER`               | P    | `razorpay` (Route, default choice) · `cashfree` (Easy Split) · `none` · `simulated` (dev/test only; refused in production, and in staging unless `ALLOW_SIMULATED_PAYMENTS=true`) |
| `ALLOW_SIMULATED_PAYMENTS`        | P    | `true` only on a staging that deliberately uses the simulated gateway; unset elsewhere (refused in production)                                                                    |
| `RAZORPAY_KEY_ID`                 | P    | Key id (`rzp_live_…`); also sent to the browser checkout                                                                                                                          |
| `RAZORPAY_KEY_SECRET`             | S    | Key secret (orders, refunds, checkout signature)                                                                                                                                  |
| `RAZORPAY_WEBHOOK_SECRET`         | S    | Secret set on the webhook in the Razorpay dashboard                                                                                                                               |
| `CASHFREE_APP_ID`                 | P    | App id                                                                                                                                                                            |
| `CASHFREE_SECRET_KEY`             | S    | Secret key (API calls and webhook signature)                                                                                                                                      |
| `CASHFREE_ENV`                    | P    | `production` (refused otherwise in production) · `sandbox`                                                                                                                        |
| `PAYMENTS_SIMULATED_SECRET`       | S    | Dev/test only: signs simulated webhooks                                                                                                                                           |
| `WEB_BASE_URL`                    | P    | `https://<web domain>`: pay links in SMS/WhatsApp and the gateway return URL (`/payment/<reference>`)                                                                             |
| `PAY_LINK_DAYS`                   | P    | Days a rent pay link stays valid (default 7)                                                                                                                                      |
| `BOOKING_REFUND_ON_TENANT_CANCEL` | P    | `full` (default) · `none`: refund the booking amount when the tenant cancels a confirmed booking                                                                                  |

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
  `RAZORPAY_WEBHOOK_SECRET`. **VERIFY** in test mode: an order with `transfers` settles to the
  linked account; `reverse_all` on refund pulls it back; `X-Razorpay-Event-Id` is present.
- **Cashfree** (paid; confirm): PG account → enable **Easy Split** → add a vendor per operator →
  vendor id → link it in NivasGo. Webhook (API version 2023-08-01): `https://api.<domain>/webhooks/cashfree`.
  **VERIFY** in sandbox: `order_splits` amounts in rupees; `refund_splits` recovers the vendor share;
  webhook signature = base64 HMAC-SHA256(timestamp + raw body, secret key).
- **Messages**: `rent.payment_link`, `payment.receipt` and `payment.refund` need DLT and WhatsApp
  template registration (en, te), like every other template (`NOTIFICATION_PROVIDER_IDS`).

The worker reconciles every 5 minutes: it asks the gateway about orders still open after 5 minutes
(missed webhooks), expires stale orders and links, and retries refunds that did not reach the gateway.

## Web (`apps/web`) and admin (`apps/admin`)

| Variable                    | App        | Kind | Production value                                                                                                       |
| --------------------------- | ---------- | ---- | ---------------------------------------------------------------------------------------------------------------------- |
| `API_URL`                   | web, admin | P    | Internal URL of the API                                                                                                |
| `COOKIE_SECURE`             | web, admin | P    | unset (Secure cookies)                                                                                                 |
| `NEXT_PUBLIC_SITE_URL`      | web        | B    | `https://<domain>`: canonical URLs, JSON-LD, sitemap; an `https://` value also turns on indexing in robots.txt         |
| `NEXT_PUBLIC_MAPS_PROVIDER` | web        | B    | same vendor as `MAPS_PROVIDER`                                                                                         |
| `NEXT_PUBLIC_MAPS_API_KEY`  | web        | B    | browser key restricted to our domains                                                                                  |
| `ANDROID_CERT_SHA256`       | web        | P    | SHA-256 fingerprint(s) of the Play app signing key (comma-separated); serves `/.well-known/assetlinks.json` (ADR 0024) |
| `APPLE_TEAM_ID`             | web        | P    | Apple team id (10 characters); serves `/.well-known/apple-app-site-association` (ADR 0024)                             |

## Mobile (`apps/mobile`)

| Variable              | Kind | Value                                                                     |
| --------------------- | ---- | ------------------------------------------------------------------------- |
| `EXPO_PUBLIC_API_URL` | B    | `https://api.<domain>` (dev: your PC's LAN IP)                            |
| `EXPO_PUBLIC_WEB_URL` | B    | `https://<domain>` (owner sign-up continues to "List your PG" on the web) |
| `EAS_PROJECT_ID`      | B    | The expo.dev project id (needed for Expo push tokens)                     |
| `APP_VARIANT`         | B    | Set by `eas.json`: `development`, `preview` or `production`               |

Builds (ADR 0024): `eas.json` profiles `development` / `preview` / `production` select the EAS environment of
the same name; set the variables above there (expo.dev → project → Environment variables). **Paid / account
steps, not done:** Expo EAS plan (builds), Apple Developer Program, Google Play developer account; the Play app
signing key fingerprint goes to `ANDROID_CERT_SHA256` on the web, the Apple team id to `APPLE_TEAM_ID`. Push:
upload the FCM service-account key (Android) and the APNs key (iOS) to EAS credentials; `EXPO_ACCESS_TOKEN` on
the API only if "enhanced push security" is turned on.

## Checklist before launch

1. Every **S** variable set from the secret store; no dev defaults (startup check passes).
2. `MAPS_PROVIDER` and `NEXT_PUBLIC_MAPS_PROVIDER` name the same vendor; VERIFY items above done.
3. `NEXT_PUBLIC_SITE_URL` is the https domain; sitemap submitted in Search Console.
4. `python -m scripts.sync_templates` run on deploy; `NOTIFICATION_PROVIDER_IDS` has no PLACEHOLDER.
5. Reference data: locality and landmark centroids in migration 011 are approximate; correct them
   (new migration) before marketing a locality.
6. Payments: `PAYMENTS_PROVIDER` is `razorpay` or `cashfree`; webhook URL and secret set at the gateway;
   every operator taking online payments has an **active** payment account; VERIFY items above done
   with a test-mode payment, a refund and a replayed webhook.
7. Police register: verify the register columns and their order (owner console register PDF/CSV,
   `app/routers/owner.py` `resident_register_pdf`) against the police **Form A** used in Hyderabad
   and Vijayawada; fix any difference with the police station before launch.
8. `APP_ENV` is set on every service (API, worker, cron jobs); a missing value stops the process.
9. Two different people hold platform_admin (needed for authority approvals).
10. Mobile: a production build installed from the store opens `https://<domain>/bookings` links in the app
    (App Links / universal links verified), receives a test push from the admin Integrations page, and stops
    receiving pushes after logout.
