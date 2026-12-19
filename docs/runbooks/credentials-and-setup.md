# Credentials to obtain and production setup

Nothing in development or CI calls a real provider. Before staging/production, collect the items
below. Never commit them: they go into the deployment's secret store and the API's environment
(see `apps/api/.env.example`). The API refuses to start in production while dev defaults remain.

## 1. SMS (TRAI DLT): OTP channel #1

Register on a DLT portal (Jio, Vodafone Idea "Vilpower", Airtel, BSNL or Tata) as a Principal Entity.

| Item                                                | Where it goes                                                 | Notes                                                                                                                                                                                                                 |
| --------------------------------------------------- | ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Principal Entity ID (PE ID)                         | `DLT_ENTITY_ID`                                               | Needs company PAN, GST/incorporation certificate, authorised signatory letter.                                                                                                                                        |
| Sender header (6 letters, e.g. `NIVSGO`)            | `SMS_SENDER_HEADER`                                           | Register as **Transactional/Service-Implicit** for OTP.                                                                                                                                                               |
| Content template IDs: `auth.otp` English and Telugu | `NOTIFICATION_PROVIDER_IDS` (`auth.otp/sms_dlt/en`, `.../te`) | Register the exact text from `app/notifications/catalog.py` (`OTP_EN`, `OTP_TE`) with `{#var#}` for the code. Telugu is a separate Unicode template. Settle the Telugu wording in `packages/i18n/REVIEW-te.md` first. |
| SMS gateway account + API key                       | new `SmsProvider` implementation + its env vars               | Choose a gateway that accepts DLT entity/template ids (e.g. MSG91, Gupshup, Kaleyra, Exotel). **Paid service: decide before signing up.** Then implement `SmsProvider.send_dlt` and set `SMS_ADAPTER`.                |

## 2. WhatsApp Cloud API: OTP fallback + owner bot

| Item                                                         | Where it goes                                                          | Notes                                                                         |
| ------------------------------------------------------------ | ---------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Meta Business account (verified) + WhatsApp Business Account | Meta Business Manager                                                  | Business verification needs company documents.                                |
| Phone number ID                                              | `WA_PHONE_NUMBER_ID`                                                   | A number not already on the WhatsApp app.                                     |
| Permanent access token (system user)                         | `WA_ACCESS_TOKEN`                                                      | Scope `whatsapp_business_messaging`.                                          |
| App secret                                                   | `WA_APP_SECRET`                                                        | Verifies webhook signatures.                                                  |
| Webhook verify token (you choose)                            | `WA_VERIFY_TOKEN`                                                      | Callback URL `https://api.<domain>/webhooks/whatsapp`.                        |
| Template: authentication OTP (en, te)                        | `NOTIFICATION_PROVIDER_IDS` (`auth.otp/whatsapp/en`, `/te`)            | Category **Authentication**, copy-code button. Name e.g. `nivasgo_login_otp`. |
| Template: `availability_check_v1` (en, te)                   | `NOTIFICATION_PROVIDER_IDS` (`availability.weekly_check/whatsapp/...`) | Category Utility; two body variables (property, beds).                        |
| Template: `availability_out_of_date_v2` (en, te)             | `NOTIFICATION_PROVIDER_IDS` (`availability.out_of_date/whatsapp/...`)  | Category Utility; three body variables (property, days, beds).                |
| Template: `availability_hidden_v1` (en, te)                  | `NOTIFICATION_PROVIDER_IDS` (`availability.hidden/whatsapp/...`)       | Category Utility; three body variables (property, days, beds).                |
| Pricing                                                      |                                                                        | Conversation-based charges apply: **paid, confirm before go-live.**           |

## 3. Email: AWS SES in ap-south-1 (Mumbai)

| Item                                                                | Where it goes                                               | Notes                                                                                             |
| ------------------------------------------------------------------- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| AWS account, SES in **ap-south-1**                                  |                                                             |                                                                                                   |
| Verified sending domain (DKIM CNAMEs, custom MAIL FROM, SPF, DMARC) | DNS                                                         | e.g. `mail.nivasgo.in`.                                                                           |
| Production access (leave the SES sandbox)                           | AWS support request                                         | Describe transactional use and bounce handling.                                                   |
| Configuration set with an SNS event destination (Bounce, Complaint) | `SES_CONFIGURATION_SET`, `SES_SNS_TOPIC_ARNS`               | SNS HTTPS subscription to `https://api.<domain>/webhooks/ses`; the API confirms it automatically. |
| IAM credentials limited to `ses:SendEmail`                          | API runtime role (preferred) or SMTP credentials (`SMTP_*`) | Choose `EMAIL_ADAPTER=ses` (API) or `smtp` with SES SMTP credentials.                             |
| From address                                                        | `EMAIL_FROM`                                                | e.g. `NivasGo <no-reply@nivasgo.in>`.                                                             |

## 4. AWS S3 (ap-south-1): files (ADR 0030)

Terraform creates both buckets, CORS, lifecycle and CloudFront (`infra/terraform/modules/storage`); nothing
is set up by hand and no access key exists: the ECS task role reads and writes.

| Item                                                                                 | Where it goes                                                        |
| ------------------------------------------------------------------------------------ | -------------------------------------------------------------------- |
| S3 endpoint `https://s3.ap-south-1.amazonaws.com`, region `ap-south-1`               | `S3_ENDPOINT_URL`, `S3_PUBLIC_ENDPOINT_URL`, `S3_REGION` (Terraform) |
| Bucket `nivasgo-private` (versioning + Object Lock, no public access)                | `S3_PRIVATE_BUCKET`, `S3_LOCK_DAYS`, `S3_LOCK_PREFIXES`              |
| Bucket `nivasgo-media` + CloudFront on `media.<domain>`                              | `S3_MEDIA_BUCKET`, `MEDIA_PUBLIC_BASE_URL`                           |
| ACM certificate for `media.<domain>` **in us-east-1** (DNS validation in Cloudflare) | Terraform `media_certificate_arn`                                    |

Leave `S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY` empty on AWS; set `S3_AUTO_CREATE_BUCKET=false`.

## 4b. Cloudflare Turnstile: bot check on the public forms (no charge)

In the Cloudflare dashboard, Turnstile → Add widget for the web domain (mode: Managed). The site key goes to
the web app as `TURNSTILE_SITE_KEY`, the secret to the API as `TURNSTILE_SECRET_KEY` (Secrets Manager). Dev and
CI use Cloudflare's documented test keys (always pass); the API refuses them in production.

## 5. Push (Firebase Cloud Messaging): later, when push is used

A Firebase project with an Android app (`com.nivasgo.app`): its `google-services.json` for the app build and a
service-account key for the API (`FCM_CREDENTIALS_JSON`). Steps: docs/runbooks/android-release.md, "Push
notifications". No Expo account is needed.

## 6. Generated secrets (no provider)

`APP_SECRET`, `JWT_KEYS`, `TOTP_ENCRYPTION_KEY`, `WA_VERIFY_TOKEN`: generate as in
`apps/api/.env.example`; rotation in `docs/runbooks/secrets-and-keys.md`.

**Test account passwords** (local, QA and PROD): generated per environment (e.g. `Ng-$(openssl rand -hex 6)-Test`),
never written into the repo, seed data, `.env.example`, Terraform/SSM placeholders or docs. Locally they live
only in the git-ignored `.local/test-passwords.txt`; on QA/PROD in the team's password manager. Phone runs type
them only through `node scripts/phone.mjs type-password` ("Phone runs with a password" in
`docs/runbooks/mobile-device-tests.md`). A password that reached a screenshot, log or commit is changed at once.

## 7. Production database and app settings

```sql
ALTER DATABASE nivasgo SET nivasgo.environment = 'production';   -- blocks demo photos
```

`APP_ENV=production`, `TRUSTED_PROXY_CIDRS` (VPC + Cloudflare) on the API and `ORIGIN_SHARED_SECRET` on web, admin and the API (same value as the Cloudflare Transform Rule; go-live-config "Cloudflare origin header"), `COOKIE_SECURE` unset (Secure).
Run `python -m scripts.sync_templates` on each deploy so the template registry matches the catalog.

## 8. Legal review before go-live

- Retention: ID images 90 days after move-out; resident register data 3 years
  (`ID_DOCUMENT_RETENTION_DAYS`, `RESIDENT_REGISTER_RETENTION_DAYS`). Police rules may require
  keeping the register longer.
- Terms of use and privacy notice text and versions (`TERMS_VERSION`, `PRIVACY_NOTICE_VERSION`).
- Masked-Aadhaar-only rule for ID uploads and the wording shown to owners.
