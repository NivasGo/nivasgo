# Incidents and personal-data breaches

For anything that threatens NivasGo's availability, money, or personal data: an outage, an attack, a
leaked secret, data seen by someone who should not see it, a lost laptop with access, a vendor breach.

> **Timelines and legal wording are drafts, to confirm with counsel.** They follow the DPDP Act 2023 and
> the DPDP Rules 2025 as we read them, and the CERT-In directions of April 2022. Counsel must confirm
> them, and the notice texts below, before launch (go-live checklist).

## 1. Roles

| Role              | Who (fill in before launch)                                                       | Decides                                                                   |
| ----------------- | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Incident lead     | On-call platform admin; Srini if unreachable                                      | Severity, containment steps, when it is over                              |
| Breach decision   | Srini (founder) with counsel                                                      | Whether it is a personal-data breach; the notices to the Board and people |
| Grievance officer | Vamsi Manala, grievance@nivasgo.com (`packages/i18n/src/company.ts`, legal pages) | Answers affected people; keeps the record of their questions              |
| Communications    | Srini                                                                             | Status page, owner and tenant messages, press                             |
| Scribe            | Anyone not doing the above                                                        | The timeline: what happened, when, who did what (UTC and IST)             |

One person may hold several roles. Two different platform admins must exist (go-live checklist); either
can act as incident lead.

## 2. Severity

- **SEV1:** personal data exposed or likely exposed; money moving wrongly; authority access misused; the
  whole service down. Start now, any hour.
- **SEV2:** a major flow broken (login, search, requests to book, payments) or a suspected attack in
  progress without known exposure. Start within 1 hour.
- **SEV3:** degraded or a single feature broken, no data risk. Next working day.

When unsure, treat it as the higher severity. Downgrade later.

## 2a. Security alarms (ADR 0026)

CloudWatch alarms on the security events (`infra/terraform/modules/app/alarms.tf`) e-mail the alarms list.
Find the lines with CloudWatch Logs Insights on the API (or worker) log group:
`filter @message like "security_event" and @message like "<event>"`. The lines hold user ids and hashed
identifiers, never phones or emails; the same hash is the same person (or IP address).

| Alarm                        | Likely cause                                                     | First steps                                                                                                                                                                 |
| ---------------------------- | ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `security-auth-failures`     | Credential stuffing, OTP guessing, SMS pumping                   | Group by `subject`/`ip`: one source or many? Tighten the Cloudflare rate limit on `/v1/auth/*`; Block a targeted account if it is being taken over; check the SMS spend.    |
| `security-access-denied`     | Someone probing admin routes or other operators' data            | Group by `user_id`: a single account is a SEV2; Block it, then check its `audit_log` for what it did read.                                                                  |
| `security-authority-denials` | An officer account reaching outside its requests or jurisdiction | SEV1 until explained. Revoke the officer's `authority_user` grant (ends their sessions) and tell the second platform admin.                                                 |
| `security-malware-found`     | An infected upload (admins also get an email)                    | The file is already quarantined and unviewable. Check `audit_log` `upload.quarantined` for the uploader; if several, Block the account and check the owner's other uploads. |

## 3. First hour: contain

Write every step in the timeline as you do it.

1. **Open an incident record** (a private doc or ticket). Note the time it was detected and by whom.
2. **Preserve evidence.** Do not delete logs, rows or files. Snapshot the database
   (AWS Backup "Create on-demand backup") before any data fix. Export the relevant `audit_log` and
   CloudWatch logs.
3. **Stop the harm** with the kill switch (section 4). Prefer the narrowest switch that stops it.
4. **Rotate what may have leaked** (docs/runbooks/secrets-and-keys.md):
   - JWT keys: remove the leaked key at once (everyone refreshes once).
   - `APP_SECRET`, gateway keys, WhatsApp/SMS/email keys, database passwords (docs/runbooks/database-roles.md).
   - A force-new ECS deployment applies the new values.
5. **End sessions** of affected accounts: admin console, Users, **Block** (ends every session at once; unblock later). Revoking a platform or authority role also ends that person's sessions.
6. **Tell the decision maker** for any SEV1 within 30 minutes, even with little information.

## 4. Kill switch checklist

Each switch is audited. Use the narrowest one that stops the harm, and write down when it was flipped.

| Problem                                                | Switch                                                                                    | Effect                                                         |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| Fraudulent or broken requests to book / visit requests | Admin console, Feature switches: **`bookings.requests` off** (reason required)            | New requests refused with "paused"; listings stay visible      |
| Payment problem (wrong amounts, gateway compromise)    | **`payments.online` off**                                                                 | Online payment refused; owners record payments by hand         |
| Abusive or leaking reviews                             | **`reviews.writing` off**; unpublish specific reviews in moderation                       | No new reviews                                                 |
| A listing exposing data or used for fraud              | Admin console: **suspend the listing** (reason shown to the owner)                        | Hidden from search (DB CHECK)                                  |
| An account misused (owner, warden, admin)              | **Block the user** (ends every session) and **revoke the role** with a reason             | Access ends at once; pushes stop                               |
| Authority access misused                               | **Revoke the authority request** (reason) and the officer's `authority_user` grant        | Disclosure window closes; officer sees nothing more            |
| Messages going to the wrong people                     | Pause the worker service (ECS desired count 0)                                            | The outbox keeps the rows; nothing is sent until it is resumed |
| Volumetric attack or credential stuffing               | Cloudflare: **Under Attack mode** on the zone; tighten rate-limit rules (infra/terraform) | Challenge for all visitors                                     |
| Admin console under attack                             | Cloudflare: restrict the admin hostname to the office IP list                             | Only listed IPs reach admin                                    |
| Everything (last resort)                               | Scale the API service to 0 behind the maintenance page                                    | Service down; data safe                                        |

After the fix: switch back in reverse order and watch the error rate for 30 minutes.

## 5. Is it a personal-data breach?

A personal-data breach is any unauthorised processing, or accidental disclosure, acquisition, sharing,
use, alteration, destruction or loss of access to personal data that compromises its confidentiality,
integrity or availability (DPDP Act s.2(u), to confirm with counsel). Examples: a resident register
visible to another operator; an export emailed to the wrong person; an ID document URL that is public;
the database or a backup copied by someone outside; a leaked admin session.

If yes, or probably yes, the breach decision maker starts section 6. Do not wait for full certainty.

## 6. Breach notices (to confirm with counsel)

| To                                    | When (draft)                                                                                                          | What                                                                                                                                                                          |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Data Protection Board of India**    | Intimation **without delay** on becoming aware; a detailed report **within 72 hours** (or longer if the Board allows) | Nature, extent, timing and location of the breach; likely impact; measures taken or proposed; findings about who caused it; measures to prevent a repeat; the people informed |
| **Affected people (Data Principals)** | **Without delay**, by the channel they use with us (SMS/WhatsApp, email, in-app)                                      | What happened and when; what data; likely consequences; what we are doing; what they can do to protect themselves; the grievance officer's contact                            |
| **CERT-In**                           | **Within 6 hours** of noticing a reportable cyber incident (data breach, unauthorised access)                         | CERT-In incident form (incident@cert-in.org.in)                                                                                                                               |
| **Owners (operators)**                | Same day, when their residents' data is involved                                                                      | What their residents were told; what they must do (for example, re-verify a register)                                                                                         |
| **Payment gateway**                   | Same day, when card or payment data may be involved                                                                   | As their merchant agreement requires                                                                                                                                          |

Draft notice to affected people (English; Telugu via the i18n review process, `docs/legal/`):

> NivasGo: On {date} we found that {what data, e.g. your name and mobile number} may have been seen by
> someone who should not have. {What we did}. You do not need to do anything / Please {action}. For
> questions, contact our Grievance Officer: {name}, {email}, {phone}. We are sorry.

Messages go through `notify()` with a registered template (DLT for SMS). Register a breach template in
advance (go-live checklist) so a notice can go out within hours.

## 7. After the incident

1. Keep the timeline, evidence and notices for at least 3 years (counsel to confirm).
2. Post-incident review within 5 working days: what happened, why, what changes (no blame).
3. Track every follow-up to done (tests, alerts, runbook changes).
4. Run the restore drill if data was changed or lost (docs/runbooks/backup-and-restore.md).
