# QA flows that depend on SMS/WhatsApp or can't work on QA (17 Dec 2026)

QA runs `SMS_ADAPTER=log` (nothing is sent), no WhatsApp, SES in sandbox (only verified addresses receive mail).
Sign-in, sign-up, verify, reset and guest requests already moved to email (ADR 0036, PRs #235–#238).

| Flow                                                                               | Depends on                       | Status on QA                                                   | Fix                                                                                                           |
| ---------------------------------------------------------------------------------- | -------------------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Rent due, payment receipt, refund to a resident                                    | SMS/WhatsApp to resident phone   | **Fixed** (#241): email to the invite-linked, verified account | —                                                                                                             |
| Move-in consent (`/v1/owner/move-in/consent`)                                      | 6-digit SMS code to the resident | **Blocked**: owner can't move anyone in on QA                  | Needs Srini's decision (DPDP consent method): consent via the invite link, or an owner-recorded paper consent |
| Payout account change "confirm it's you"                                           | SMS code to owner                | Blocked                                                        | Move to an emailed link (same as password reset); auth change, own PR                                         |
| UPI "not received" / UPI changed notices to a resident without the request account | SMS/WhatsApp only                | **Fixed** (#241): email to the linked, verified account        | —                                                                                                             |
| Mobile number change (`account.phone_changed`)                                     | SMS                              | Not delivered                                                  | Hidden while `MOBILE_LOGIN_ENABLED=false`; no change needed                                                   |
| Support acknowledgement (`support.ack` sms)                                        | SMS                              | Email template exists and is used                              | —                                                                                                             |
| WhatsApp bot replies                                                               | WhatsApp Cloud API               | Off on QA                                                      | Needs WhatsApp Business approval                                                                              |
| App waitlist code                                                                  | SMS                              | Not delivered                                                  | Email confirm exists (`app_waitlist.confirm`)                                                                 |
| Any email to an unverified address                                                 | SES sandbox                      | Not delivered                                                  | SES production access (denied; appeal needed)                                                                 |
| Pay online                                                                         | Gateway test keys                | Not configured on QA                                           | Go-live check; no real-money tests                                                                            |
| Sign-up bot protection                                                             | Turnstile                        | Not in app                                                     | Follow-up (ADR 0036 §4)                                                                                       |

## Found on the QA walk (390, en + te)

| Screen                        | Finding                                                           | Status                                                 |
| ----------------------------- | ----------------------------------------------------------------- | ------------------------------------------------------ |
| Admin · Users & data requests | "Find a person" searches by phone only; email is now the identity | Open: admin lookup by email (privacy endpoint, own PR) |
| Owner · Staff & logins        | Help said wardens and staff log in with their mobile number       | Fixed (#242)                                           |
| Tenant/owner · Account (te)   | "Verified" badge ran past the card edge next to a long email      | Fixed (#242)                                           |
| Admin · Dashboard             | "Integration failures (24 h)": 4                                  | Expected on QA (SMS log adapter, SES sandbox)          |
