# India DLT and WhatsApp template inventory

Every SMS sent in India must match a template registered on a DLT platform (TRAI), and every WhatsApp
business-initiated message must match an approved WhatsApp template. This page lists **every** message
template the code can send, read off the code on branch `docs/india-payments-dlt-gst` (= `main` at
`401d862`). Templates added by open PRs (for example #55, contact forms) are added here when those PRs
merge.

---

## 1. Where the templates live

| What                    | Where                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Source of truth (texts) | `apps/api/app/notifications/catalog.py`, list `CATALOG` (`TemplateDef`: event, channel, language, body, category, variables, provider id). Visits, bookings, reviews and admin decisions are generated from `REQUEST_EVENTS` + `PUSH_TEXT` by `_request_templates()`.                                                                                                                                                                                                              |
| Database copy           | table `notification_templates` (`009_notifications.sql`), filled by `sync_templates()` (`python -m scripts.sync_templates`, run on deploy, seed and tests). Migration 009 also inserts one `whatsapp.bot_reply` row; no other migration inserts templates.                                                                                                                                                                                                                         |
| Sending                 | only `notify()` in `apps/api/app/notifications/service.py` (one outbox, ADR 0015). Callers: `app/requests.py` `_send` / `tell_owners` / `send_to_user`, `app/payments.py`, `app/routers/payments.py`, `app/routers/owner.py`, `app/accounts.py`, `app/security/otp.py`, `app/consent.py`, `app/authority.py`, `app/scanning.py`, `app/devices.py`, `app/routers/admin.py`, `app/routers/waitlist.py`, `app/routers/whatsapp.py`, `jobs/vacancy_ping.py`, `scripts/notify_test.py`. |
| Provider ids            | every SMS and WhatsApp id in `catalog.py` starts with `PLACEHOLDER`. Real ids go in `NOTIFICATION_PROVIDER_IDS` (JSON, key `"<event>/<channel>/<language>"`), read by `_overrides()` in `sync_templates()`. Nothing to change in code.                                                                                                                                                                                                                                             |
| Guards                  | DB CHECKs in `009_notifications.sql`: an `sms_dlt` template must be `kind = template` with a provider id; a WhatsApp template needs a provider id unless it is a `session` message. `SmsDltAdapter.send` refuses a `PLACEHOLDER` id, so an unregistered SMS fails and falls back to the next channel (SMS → WhatsApp → email).                                                                                                                                                     |
| Telugu review           | Telugu notification texts are in `catalog.py`, not in `packages/i18n`. `catalog.py` says they need native review via `packages/i18n/REVIEW-te.md`, but REVIEW-te.md has no rows for notification templates on this branch (only UI strings, e.g. notification settings).                                                                                                                                                                                                           |

How SMS variables reach DLT: the adapter sends our variables in template order (`OutgoingMessage.values`).
MSG91 needs its template variables named `var1`, `var2`, … in DLT order (`Msg91Provider`); Gupshup gets the
fully rendered text (`GupshupProvider`). Telugu SMS go as Unicode (`unicode = language == "te"`).
Variables starting with `_` (`booking.requested`: `_accept`, `_decline`) are WhatsApp quick-reply button
payloads: never in the visible text, never DLT values. In the email they become Accept / Decline links to the
console (`app/notifications/quick_reply.py`); a tap or a click only opens the request, it never acts (ADR 0017).

---

## 2. Counts (this branch)

**48 events.** Every template exists in **English and Telugu**.

| Channel                | Templates                                                        | Registration                                                                              |
| ---------------------- | ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `sms_dlt`              | **72** (36 events × en/te)                                       | each one on the DLT portal (a DLT template is one language)                               |
| `whatsapp` (template)  | **76** (38 events × en/te) = 38 template names, 2 languages each | Meta approval; en and te share one template name (e.g. `PLACEHOLDER_booking_accepted_v1`) |
| `whatsapp` (session)   | 2 (`whatsapp.bot_reply`)                                         | none: free-form replies inside the 24-hour customer-service window                        |
| `email_ses`            | 76                                                               | none (SES sender domain must be verified)                                                 |
| `push_expo`            | 58                                                               | none                                                                                      |
| **Total catalog rows** | **282**                                                          |                                                                                           |

The previous version of this page said 66 SMS and 70 WhatsApp. The catalog has not changed since then
(`git diff 06606ab HEAD -- apps/api/app/notifications/` is empty); those figures were the counts before
`waitlist.bed_open` (+2 SMS, +2 WhatsApp) was added. 2026-12-05: `account.password_set` added (+2 SMS,
+2 WhatsApp, +2 email, +2 push) and `account.password_changed` by push (+2); go-live item 11 updated to 72 / 76.

---

## 3. Registration notes (carried over and updated)

### 3.1 Re-register: product-language change (brand upgrade, section 4)

NivasGo lists places to live (PGs, hostels, co-living, student housing), so "PG" is no longer the umbrella
word. These templates changed text; register the new text (or re-register if the old one was submitted).

| Event                | Channels                                         | Languages | Provider id(s) in catalog.py                                                    | Old text (part)                                          | New text (part)                                                   | Status      |
| -------------------- | ------------------------------------------------ | --------- | ------------------------------------------------------------------------------- | -------------------------------------------------------- | ----------------------------------------------------------------- | ----------- |
| `rent.reminder`      | sms_dlt, whatsapp                                | en, te    | `PLACEHOLDER-DLT-RENT-REMINDER-EN/TE`, `PLACEHOLDER_rent_reminder_v1`           | "Please pay the PG." / "దయచేసి PGకి చెల్లించండి."               | "Please pay the owner." / "దయచేసి యజమానికి చెల్లించండి."                   | re-register |
| `upload.quarantined` | sms_dlt, whatsapp (email, push: no registration) | en, te    | `PLACEHOLDER-DLT-UPLOAD_QUARANTINED-EN/TE`, `PLACEHOLDER_upload_quarantined_v1` | "…or for your PG failed our virus check…" / "…మీ PG కోసం…" | "…or for your property failed our virus check…" / "…మీ ప్రాపర్టీ కోసం…" | re-register |

### 3.1a New with the contact form (#55): register before launch

Not yet in the counts in section 2 (two events, four SMS rows).

| Event               | Channels                         | Languages | Provider ids to fill                      | Text                                                                                                                                                          |
| ------------------- | -------------------------------- | --------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `support.ack`       | sms_dlt (email: no registration) | en, te    | `PLACEHOLDER-DLT-SUPPORT-ACK-EN/TE`       | "NivasGo: we got your message. Your ticket number is {ref}. We will reply on this number." / "NivasGo: మీ సందేశం అందింది. మీ టికెట్ నంబర్ {ref}. ఈ నంబర్‌కే సమాధానం ఇస్తాం." |
| `app_waitlist.code` | sms_dlt                          | en, te    | `PLACEHOLDER-DLT-APP-WAITLIST-CODE-EN/TE` | "{code} is your NivasGo code to confirm the owner app waitlist. Do not share it." / "యజమాని యాప్ వెయిట్‌లిస్ట్ నిర్ధారణకు మీ NivasGo కోడ్ {code}. ఎవరికీ చెప్పకండి."               |

`support.ack` by SMS goes only to a logged-in person's verified mobile; an anonymous ticket never gets an SMS
(the number is not verified): it gets the email, if one was given, and the number on screen. So the SMS
template stays on the list, for logged-in people only. `app_waitlist.code` is the owner-app waitlist's double
opt-in (DLT content type: service-implicit, like OTPs). Email-only templates (`app_waitlist.confirm`,
`admin.support_flood`) need no registration.

### 3.1b Owner tools (#75): availability freshness, re-register and new

The listing now leaves search at 14 days (VACANCY_HIDE_DAYS), not 7, so the 7-day message no longer says it is
hidden. WhatsApp only (no SMS, so no DLT entry); Meta category Utility.

| Event                      | Channels | Languages | Provider id(s) in catalog.py                                                             | Old text (part)                          | New text (part)                                                                                                                          | Status               |
| -------------------------- | -------- | --------- | ---------------------------------------------------------------------------------------- | ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| `availability.out_of_date` | whatsapp | en, te    | `PLACEHOLDER_availability_out_of_date_v2` (was `..._v1`; if v1 was submitted, retire it) | "…so the listing is hidden from search." | "…so people searching see 'Availability may be out of date' and the listing will soon leave search." (te: `AVAILABILITY_OUT_OF_DATE_TE`) | register v2 (not v1) |

New, WhatsApp only:

| Event                 | Channels                  | Languages | Provider id(s) in catalog.py         | Text                                                                                                                                                                                                                                            | Variables            | Status   |
| --------------------- | ------------------------- | --------- | ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- | -------- |
| `availability.hidden` | whatsapp (no SMS, no DLT) | en, te    | `PLACEHOLDER_availability_hidden_v1` | "{property}: beds were last confirmed {days} days ago, so the listing is no longer in search results. Reply 'yes' if {beds} beds are still available to bring it back, or update them in NivasGo." (te: `AVAILABILITY_HIDDEN_TE` in catalog.py) | property, days, beds | register |

`availability.hidden`: owners and wardens, once a week while a listing with available beds is out of search
(14+ days without a confirmation). Meta category Utility.

### 3.2 New: register

| Event               | Channels                                         | Languages | Provider id(s) in catalog.py                                                  | Variables                  | Status   |
| ------------------- | ------------------------------------------------ | --------- | ----------------------------------------------------------------------------- | -------------------------- | -------- |
| `waitlist.bed_open` | sms_dlt, whatsapp (email, push: no registration) | en, te    | `PLACEHOLDER-DLT-WAITLIST_BED_OPEN-EN/TE`, `PLACEHOLDER_waitlist_bed_open_v1` | property, room, link (URL) | register |

"Notify me" on a full room type (part A2): sent when a bed opens, at most 3 times per request; a request
expires after 60 days. Sent by `app/routers/waitlist.py` → `send_to_user`.

### 3.1c Owner request alerts (2026-12-08): DRAFT, register before go-live

New owner routing for `visit.requested` and `booking.requested`: push (app signed in) + verified email +
WhatsApp, each with the way to reply; **SMS only as the fallback** (WhatsApp failed, or the owner has no app and no
verified email, in which case WhatsApp and SMS both go). The SMS for `booking.requested` now carries the console
link, so its DLT text has one more variable (`{#var#}` = the link). The old SMS text (no link) is replaced, not
added: if it was ever submitted, retire it. Nothing is registered yet (every SMS id in the catalog is still a
`PLACEHOLDER`), so this is simply the text to submit.

| Event               | Channel | Lang | Provider id                            | Draft text (DLT form)                                                                                     | Variables (DLT order)                   | Status                             |
| ------------------- | ------- | ---- | -------------------------------------- | --------------------------------------------------------------------------------------------------------- | --------------------------------------- | ---------------------------------- |
| `booking.requested` | sms_dlt | en   | `PLACEHOLDER-DLT-BOOKING_REQUESTED-EN` | "NivasGo: {#var#} sent a request to book {#var#}: {#var#}, move-in {#var#}. Accept or decline: {#var#}"   | property, name, room, move_in, **link** | **draft, register before go-live** |
| `booking.requested` | sms_dlt | te   | `PLACEHOLDER-DLT-BOOKING_REQUESTED-TE` | "NivasGo: {#var#}లో బుక్ చేయడానికి {#var#} అభ్యర్థన పంపారు: {#var#}, చేరిక {#var#}. అంగీకరించండి లేదా తిరస్కరించండి: {#var#}" | property, name, room, move_in, **link** | **draft, register before go-live** |

(Values go to the provider in the catalog's order: property, name, room, move_in, link; MSG91 gets them as
`var1`..`var5`. In the English sentence `{#var#}` for the name comes first, so map the DLT variable slots to the catalog
order when registering.) The link is a short opaque
link, `https://<WEB_BASE_URL host>/r/<8 characters>` (migration 061, `request_link_codes`; valid 7 days, resolved
only for a logged-in owner or warden of that operator): **29 characters with the production host `nivasgo.in`**, so it
fits one DLT variable (30). A longer host would not: keep `WEB_BASE_URL` short. The domain must be whitelisted on
DLT. The SMS and the push carry this link; the WhatsApp and email texts are unchanged (buttons, no visible ids), so
nothing there needs re-registering.

### 3.3 Proposed, waiting for Srini (privacy notice)

`resident.consent_code` is the privacy notice a resident agrees to at move-in, so its wording is not
changed without Srini's OK. **It still says "The PG and NivasGo keep…"** on this branch.

| Event                   | Channels          | Languages                          | Provider id(s)                                                          | Proposed new text (part)                                                                                                                                                                                                                         | Status                                |
| ----------------------- | ----------------- | ---------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------- |
| `resident.consent_code` | sms_dlt, whatsapp | en, te, hi (hi draft, 18 Dec 2026) | `PLACEHOLDER-DLT-CONSENT-EN/TE/HI`, `PLACEHOLDER_resident_consent_code` | "The property and NivasGo keep your name, phone, masked ID, address and emergency contact for the resident register required by police. Give this code only to the property's staff in front of you." / "…ప్రాపర్టీ మరియు NivasGo…ప్రాపర్టీ సిబ్బందికి మాత్రమే…" | **needs Srini**: OK, then re-register |

### 3.4 Copy issues found while compiling this list

Registering a text and then changing it costs a re-registration, so these are worth settling first.

| Event               | Issue                                                                                                                                                                                                                                                            |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `payment.refund`    | **Fixed (#wording-slips):** now "The {amount} you paid for {property} is being refunded …", right for a booking amount, rent or a deposit. Email subject "Refund".                                                                                               |
| `payment.refund`    | **Fixed:** `{reason}` on an owner cancellation is now "The owner cancelled your booking." (The reason is still English inside a Telugu message.)                                                                                                                 |
| `rent.payment_link` | **Fixed:** deposit links now send the new `deposit.payment_link` ("your deposit for {property} is {amount}"); rent links keep this text.                                                                                                                         |
| Long free-text vars | `{reason}`, `{resolution}`, `{outcome}` (up to 300 chars), `{address}`, `{org}`, `{text}` can be long. DLT aggregators limit the length of each variable slot; **needs Srini** to confirm the limit with the SMS provider (MSG91 or Gupshup) before registering. |
| URLs in SMS         | Every `{link}` is a `WEB_BASE_URL` URL. DLT needs the domain whitelisted for URLs in SMS (go-live-config.md).                                                                                                                                                    |

---

## 4. Full inventory

Columns:

- **Channels**: templates that exist in `catalog.py`. All are en + te.
- **DLT type**: proposed DLT content type for the SMS template (TRAI TCCCPR 2018 categories: transactional,
  service-implicit, service-explicit, promotional). The catalog's own `category` field (security,
  bookings, payments, owner_ops, reviews, system) is a user-preference category, not a DLT type.
- **WA category**: proposed Meta template category (Authentication / Utility / Marketing).
- **Since previous version**: compared with the previous version of this page (`git show
HEAD:docs/INDIA_DLT_TEMPLATE_INVENTORY.md`). "First listed" means the template existed in code before but
  this page did not list it; no template text changed since that version.
- **Registration**: DLT = register on the DLT portal (en + te: 2 templates); WA = Meta approval (1 name, 2 languages).

No template on this branch is promotional or marketing; none should be registered as such.

### 4.1 Security and accounts

| Event                           | Sent by                                      | Channels                                | Variables                  | DLT type                         | WA category          | Since previous version          | Registration                                    |
| ------------------------------- | -------------------------------------------- | --------------------------------------- | -------------------------- | -------------------------------- | -------------------- | ------------------------------- | ----------------------------------------------- |
| `auth.otp`                      | `app/security/otp.py`                        | sms_dlt, whatsapp                       | code                       | transactional (OTP) — see note 1 | Authentication       | first listed                    | DLT, WA                                         |
| `account.password_changed`      | `app/devices.py` → `tell_account`            | sms_dlt, whatsapp, email_ses, push_expo | —                          | service-implicit                 | Utility              | first listed                    | DLT, WA                                         |
| `account.password_set`          | `app/devices.py` → `tell_account`            | sms_dlt, whatsapp, email_ses, push_expo | —                          | service-implicit                 | Utility              | new (2026-12-05)                | DLT, WA                                         |
| `account.phone_changed`         | `app/accounts.py` (to the old number)        | sms_dlt, whatsapp                       | last4                      | service-implicit                 | Utility              | first listed                    | DLT, WA                                         |
| `account.new_device`            | `app/devices.py` → `tell_account`            | sms_dlt, whatsapp, email_ses, push_expo | —                          | service-implicit                 | Utility              | first listed                    | DLT, WA                                         |
| `upload.quarantined`            | `app/scanning.py` → `send_to_user`           | sms_dlt, whatsapp, email_ses, push_expo | —                          | service-implicit                 | Utility              | listed: re-register (§3.1)      | DLT, WA                                         |
| `resident.consent_code`         | `app/consent.py` (to the resident)           | sms_dlt, whatsapp                       | code, property             | service-implicit — see note 1    | Utility — see note 1 | listed: proposal waiting (§3.3) | DLT, WA                                         |
| `integration.test`              | `app/routers/admin.py` (admin's own number)  | sms_dlt, whatsapp, email_ses, push_expo | channel                    | service-implicit                 | Utility              | first listed                    | DLT, WA (only if SMS/WhatsApp tests are wanted) |
| `account.exists`                | `app/accounts.py`                            | email_ses                               | link                       | —                                | —                    | first listed                    | none                                            |
| `account.password_reset`        | `app/accounts.py`                            | email_ses                               | link                       | —                                | —                    | first listed                    | none                                            |
| `account.login_cooldown`        | `app/accounts.py`                            | email_ses                               | link                       | —                                | —                    | first listed                    | none                                            |
| `account.verify_email`          | `app/security/otp.py`                        | email_ses                               | code, link                 | —                                | —                    | first listed                    | none                                            |
| `account.email_changed`         | `app/accounts.py` (to the old address)       | email_ses                               | —                          | —                                | —                    | first listed                    | none                                            |
| `admin.authority_org_created`   | `app/authority.py` → `tell_other_admins`     | email_ses                               | by, org                    | —                                | —                    | first listed                    | none                                            |
| `admin.authority_officer_added` | `app/routers/users.py` → `tell_other_admins` | email_ses                               | by, officer, org           | —                                | —                    | first listed                    | none                                            |
| `admin.malware_found`           | `app/scanning.py`                            | email_ses                               | upload, purpose, signature | —                                | —                    | first listed                    | none                                            |
| `system.test_email`             | `scripts/notify_test.py`                     | email_ses                               | env                        | —                                | —                    | first listed                    | none                                            |

Note 1: whether a non-bank OTP may use the DLT "transactional" type, or must be service-implicit, depends on
the operator's DLT portal; **needs Srini** to confirm with the SMS provider. The WhatsApp OTP text is Meta's
fixed authentication wording (`WA_OTP_EN/TE`), not ours. `resident.consent_code` carries a code but is a
consent step, not a login; Meta may insist on the Authentication category for any message with a code —
check at submission.

### 4.2 Visits and bookings (`app/requests.py`; to tenants SMS → WhatsApp → verified email, plus a generic push; to owners for `visit.requested` and `booking.requested`: push + email + WhatsApp, SMS only as fallback, see 3.1c)

| Event                     | To               | Variables                                            | DLT type         | WA category                                      | Since previous version | Registration |
| ------------------------- | ---------------- | ---------------------------------------------------- | ---------------- | ------------------------------------------------ | ---------------------- | ------------ |
| `visit.requested`         | owners           | property, name, when                                 | service-implicit | Utility                                          | first listed           | DLT, WA      |
| `visit.time_accepted`     | owners           | property, name, when                                 | service-implicit | Utility                                          | first listed           | DLT, WA      |
| `visit.cancelled`         | owners           | property, name, when                                 | service-implicit | Utility                                          | first listed           | DLT, WA      |
| `visit.confirmed`         | tenant           | property, when, address, phone, link                 | service-implicit | Utility                                          | first listed           | DLT, WA      |
| `visit.new_time_proposed` | tenant           | property, when, link                                 | service-implicit | Utility                                          | first listed           | DLT, WA      |
| `visit.declined`          | tenant           | property, reason, link                               | service-implicit | Utility                                          | first listed           | DLT, WA      |
| `visit.expired`           | tenant           | property, link                                       | service-implicit | Utility                                          | first listed           | DLT, WA      |
| `booking.requested`       | owners           | property, name, room, move_in, `_accept`, `_decline` | service-implicit | Utility (2 quick-reply buttons: Accept, Decline) | first listed           | DLT, WA      |
| `booking.accepted`        | tenant           | property, amount, pay_by, link                       | service-implicit | Utility                                          | first listed           | DLT, WA      |
| `booking.declined`        | tenant           | property, reason, link                               | service-implicit | Utility                                          | first listed           | DLT, WA      |
| `booking.confirmed`       | tenant           | property, move_in, address, phone, link              | service-implicit | Utility                                          | first listed           | DLT, WA      |
| `booking.cancelled`       | tenant or owners | property, reason, link                               | service-implicit | Utility                                          | first listed           | DLT, WA      |
| `booking.expired`         | tenant           | property, link                                       | service-implicit | Utility                                          | first listed           | DLT, WA      |
| `booking.hold_released`   | owners           | property                                             | service-implicit | Utility                                          | first listed           | DLT, WA      |
| `waitlist.bed_open`       | tenant           | property, room, link                                 | service-implicit | Utility                                          | listed: new (§3.2)     | DLT, WA      |

Each event also has an `email_ses` template (subject "NivasGo: …") and a `push_expo` template with a
generic lock-screen text and only `{link}` as data; neither needs registration.

### 4.3 Payments and rent (to residents' phones; SMS → WhatsApp)

| Event                              | Sent by                                                                                                     | Channels                                | Variables                               | DLT type         | WA category | Since previous version     | Registration |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------- | --------------------------------------- | --------------------------------------- | ---------------- | ----------- | -------------------------- | ------------ |
| `rent.reminder`                    | `app/routers/owner.py` (remind all, when online payment is off)                                             | sms_dlt, whatsapp                       | name, property, amount                  | service-implicit | Utility     | listed: re-register (§3.1) | DLT, WA      |
| `rent.due`                         | `app/rent.py` (daily on the rent day; the owner's Raise this month's rent)                                  | sms_dlt, whatsapp                       | name, property, amount, date            | service-implicit | Utility     | new                        | DLT, WA      |
| `rent.payment_link`                | `create_payment_link`; owner.py remind all (when online)                                                    | sms_dlt, whatsapp                       | name, property, amount, link            | service-implicit | Utility     | first listed               | DLT, WA      |
| `deposit.payment_link`             | `create_payment_link` with `purpose = deposit`                                                              | sms_dlt, whatsapp                       | name, property, amount, link            | service-implicit | Utility     | new                        | DLT, WA      |
| `payment.receipt`                  | `app/payments.py` → `_send_receipt`                                                                         | sms_dlt, whatsapp                       | amount, property, number                | service-implicit | Utility     | first listed               | DLT, WA      |
| `payment.refund`                   | `app/payments.py` → `_send_refund_notice` (tenant; `_send` chain; a pay link: the resident's phone)         | sms_dlt, whatsapp, email_ses, push_expo | amount, property, reason                | service-implicit | Utility     | first listed               | DLT, WA      |
| `upi.refund_due`                   | `app/upi_payments.py` → `refund_followups` (owners; days 2 and 4)                                           | sms_dlt, whatsapp, email_ses, push_expo | property, name, amount, ref, days, link | service-implicit | Utility     | new                        | DLT, WA      |
| `upi.refund_escalated`             | `refund_followups` at 7 days (tenant)                                                                       | sms_dlt, whatsapp, email_ses, push_expo | property, amount, ref                   | service-implicit | Utility     | new                        | DLT, WA      |
| `upi.refund_escalated_owner`       | `refund_followups` at 7 days (owners)                                                                       | sms_dlt, whatsapp, email_ses, push_expo | property, name, amount, ref, days, link | service-implicit | Utility     | new                        | DLT, WA      |
| `payment.chargeback`               | `app/payments.py` → `_apply_dispute` (owners + wardens; a chargeback opened)                                | sms_dlt, whatsapp, email_ses, push_expo | property, amount, ref                   | service-implicit | Utility     | new                        | DLT, WA      |
| `payment.chargeback_lost`          | `_apply_dispute` (owners + wardens; the chargeback was lost)                                                | sms_dlt, whatsapp, email_ses, push_expo | property, amount, ref                   | service-implicit | Utility     | new                        | DLT, WA      |
| `payment_account.change_requested` | `app/payment_account_changes.py` → `request` (owners, at once: an admin asked to change the payout account) | sms_dlt, whatsapp, email_ses, push_expo | bank                                    | service-implicit | Utility     | new                        | DLT, WA      |

`{amount}` is already formatted (`rupees()` / `fmt_paise`, e.g. `₹6,500`); the stored amount stays integer
paise.

### 4.4 Reviews, admin decisions, authority (`_send` / `tell_owners`; same chain as 4.2)

| Event                     | To                                           | Variables                | DLT type         | WA category | Since previous version | Registration |
| ------------------------- | -------------------------------------------- | ------------------------ | ---------------- | ----------- | ---------------------- | ------------ |
| `review.published`        | review author                                | property                 | service-implicit | Utility     | first listed           | DLT, WA      |
| `review.rejected`         | review author                                | property, reason         | service-implicit | Utility     | first listed           | DLT, WA      |
| `review.new`              | owners                                       | property                 | service-implicit | Utility     | first listed           | DLT, WA      |
| `compliance.rejected`     | owners                                       | property, reason         | service-implicit | Utility     | first listed           | DLT, WA      |
| `listing.suspended`       | owners                                       | property, reason         | service-implicit | Utility     | first listed           | DLT, WA      |
| `dispute.resolved`        | person who reported                          | property, resolution     | service-implicit | Utility     | first listed           | DLT, WA      |
| `data_request.closed`     | requester                                    | outcome                  | service-implicit | Utility     | first listed           | DLT, WA      |
| `authority.access_notice` | owners (`app/authority.py` → `_tell_owners`) | org, property, reference | service-implicit | Utility     | first listed           | DLT, WA      |

Each also has `email_ses` and `push_expo` templates (no registration). `authority.access_notice` is sent
SMS → WhatsApp → email only; its push template exists but this path does not send it.

### 4.5 Owner operations over WhatsApp only (no SMS)

| Event                       | Sent by                             | Kind     | Variables            | WA category | Since previous version | Registration                                   |
| --------------------------- | ----------------------------------- | -------- | -------------------- | ----------- | ---------------------- | ---------------------------------------------- |
| `availability.weekly_check` | `jobs/vacancy_ping.py`              | template | property, beds       | Utility     | first listed           | WA (`PLACEHOLDER_availability_check_v1`)       |
| `availability.out_of_date`  | `jobs/vacancy_ping.py`              | template | property, days, beds | Utility     | first listed           | WA (`PLACEHOLDER_availability_out_of_date_v1`) |
| `whatsapp.bot_reply`        | `app/routers/whatsapp.py` → `reply` | session  | text                 | —           | first listed           | none (24-hour window only)                     |

---

## 5. Provider ids to register

SMS (`sms_dlt`), one DLT template id per event and language. Catalog placeholder patterns:

| Group                                        | Placeholder pattern                                                                                                  |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Login code                                   | `PLACEHOLDER-DLT-OTP-EN/TE`                                                                                          |
| Consent                                      | `PLACEHOLDER-DLT-CONSENT-EN/TE`                                                                                      |
| Password / phone changed                     | `PLACEHOLDER-DLT-PASSWORD-CHANGED-EN/TE`, `PLACEHOLDER-DLT-PHONE-CHANGED-EN/TE`                                      |
| Rent reminder                                | `PLACEHOLDER-DLT-RENT-REMINDER-EN/TE`                                                                                |
| Pay link, receipt                            | `PLACEHOLDER-DLT-RENT-PAYMENT_LINK-EN/TE`, `PLACEHOLDER-DLT-PAYMENT-RECEIPT-EN/TE`                                   |
| Visits, bookings, reviews, decisions, refund | `PLACEHOLDER-DLT-<EVENT_WITH_UNDERSCORES>-EN/TE`, e.g. `PLACEHOLDER-DLT-BOOKING_ACCEPTED-EN`                         |
| Upload, new device, integration test         | `PLACEHOLDER-DLT-UPLOAD_QUARANTINED-…`, `PLACEHOLDER-DLT-ACCOUNT_NEW_DEVICE-…`, `PLACEHOLDER-DLT-INTEGRATION_TEST-…` |

WhatsApp: one template name per event, with en and te language variants: `PLACEHOLDER_nivasgo_login_otp`,
`PLACEHOLDER_resident_consent_code`, `PLACEHOLDER_<event_with_underscores>_v1` for the rest (e.g.
`PLACEHOLDER_booking_requested_v1`, `PLACEHOLDER_payment_refund_v1`), and the two availability names in 4.5.

Once approved, put the real ids in `NOTIFICATION_PROVIDER_IDS`, e.g.
`{"booking.accepted/sms_dlt/te": "<19-digit DLT id>", "booking.accepted/whatsapp/te": "<approved name>"}`;
`sync_templates()` applies them on the next deploy. With MSG91, also map each DLT id to MSG91's template id in
`MSG91_TEMPLATE_MAP`. Account-level items (go-live-config.md): `DLT_ENTITY_ID`, `SMS_SENDER_HEADER`
(6-letter header, e.g. `NIVSGO`), WhatsApp Business account and phone number id. **[Srini]** registration
on the DLT portal and with Meta is done from Srini's accounts.

Until an id is set, that channel fails for that template and the message falls back to the next channel;
if every channel fails the outbox row is recorded as undeliverable, never silently dropped
(`_fallback` in `service.py`).
