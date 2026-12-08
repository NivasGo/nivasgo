# 0015 — One notification outbox, a template registry, channel adapters

**Status:** Accepted (2026-12-01). Replaces the `wa_outbox` part of ADR 0004.

## Context

India's rules shape every channel: SMS must use DLT-registered templates (entity id, sender header,
template id), business-initiated WhatsApp messages must use Meta-approved templates, and email from
SES needs a verified domain and bounce handling. OTP delivery is security-critical. Nothing may be
sent for a change that rolled back, and nothing real may be sent from development.

## Decision

- **One outbox** (`notifications_outbox`), written in the caller's transaction and delivered by the
  worker (`FOR UPDATE SKIP LOCKED`, retries with backoff). Urgent messages (OTP) go out within about a
  second.
- **Template registry** (`notification_templates`): event_key, channel, language (en/te),
  provider_template_id (DLT template id / WhatsApp template name / SES template), ordered variables,
  priority, category, active. `notify()` raises if any channel in the chain lacks an active template
  or the variables don't match. DB CHECKs: SMS rows must be DLT templates with an id; only WhatsApp
  may use `session` (free-form replies inside the 24-hour window, used by the owner bot). The
  catalog lives in `app/notifications/catalog.py` and is synced by the seed/deploy; provider ids are
  placeholders until registered (override with `NOTIFICATION_PROVIDER_IDS`).
- **Adapters** per channel: `sms_dlt` (provider-agnostic `DltSmsRequest`: entity id, header,
  template id, ordered values, unicode), `whatsapp` (Cloud API templates with positional parameters),
  `email_ses` (SES v2 API in ap-south-1, or SMTP), `push_expo`, and a `log` adapter used by default
  locally. In `APP_ENV=development` only, the log adapter mirrors messages into Mailpit so developers
  can read OTPs; a test proves it is off in test/staging/production. Production refuses to start with
  log adapters.
- **Fallback chains:** e.g. OTP = SMS then WhatsApp; the next channel is queued when one finally fails.
- **Sensitive variables** (OTP codes) are scrubbed from the outbox after delivery or final failure.
  Adapters log only metadata (masked recipient, template), never text or variables.
- **Preferences:** per user, category and channel; `security` cannot be muted (DB CHECK). Quiet hours
  (default 21:00–08:00 IST) defer non-urgent messages, except deadline messages (`DEADLINE_EVENTS` in
  the catalog: a new visit request or request to book for the owner, a proposed visit time or "accepted,
  pay the booking amount" for the tenant). Those start a reply or payment clock, so they go at once
  (2026-12-05: a 2:30 AM request had waited until 8 AM).
- **SES feedback:** `/webhooks/ses` receives SNS notifications, verifies the SNS signature (certificate
  host must be `sns.<region>.amazonaws.com`) and topic allow-list, and adds permanent bounces and
  complaints to `email_suppressions` (SHA-256 of the address). Suppressed addresses are never emailed.

## Consequences

- Adding a message = add catalog rows (en + te), register them with the provider, then call
  `notify()`. A missing template fails tests, not production users.
- An SMS gateway still has to be chosen; the interface is ready (`SmsProvider.send_dlt`).
- Owner alerts for new visit and booking requests (2026-12-08) are not one fallback chain: push + verified email +
  WhatsApp each go out, with SMS only as WhatsApp's fallback (or, for an owner with no app and no verified email,
  alongside it). A message may carry an optional `link` variable that some of its channel templates (the SMS, the
  push) use and others (the registered WhatsApp text) leave out; any other extra variable is still refused.
  The SMS and push link is a short opaque code (`/r/<8 characters>`, table `request_link_codes`, 7 days), never a
  booking id: a DLT variable holds 30 characters and no message shows a raw id. Resolving it needs an owner or
  warden login for that operator, only reads, and is audited (`requests.link_opened`).
