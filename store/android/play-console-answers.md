# Play Console answers (drafts)

Drafts from what the app and API actually do. Check each against the build you upload; Srini reviews and submits.
No answer here invents a number, rating or certification.

## Store settings

| Field                | Answer                                                                                                                                                                                                                                               |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| App name             | NivasGo: PG, Hostel, Co-living (Telugu and Hindi names in `listing-te-IN.md` and `listing-hi-IN.md`)                                                                                                                                                 |
| Default language     | English (India) en-IN; add Telugu te-IN and Hindi hi-IN                                                                                                                                                                                              |
| App or game          | App                                                                                                                                                                                                                                                  |
| Free or paid         | Free (no in-app purchases; NivasGo takes no payment from tenants)                                                                                                                                                                                    |
| Category             | House & Home                                                                                                                                                                                                                                         |
| Tags                 | Real estate / rental, Housing (pick what Play offers; no "dating" or "social")                                                                                                                                                                       |
| Contact email        | NOT FOUND IN THE REPO. Srini: use one mailbox that is read daily (Play shows it publicly). The web footer and `/contact` only offer a form and the Grievance officer address from server config (`GRIEVANCE_OFFICER_EMAIL`), which is unset locally. |
| Contact website      | https://nivasgo.com                                                                                                                                                                                                                                  |
| Contact phone        | Optional. Leave empty unless `SUPPORT_PHONE` is live.                                                                                                                                                                                                |
| Privacy policy URL   | https://nivasgo.com/legal/privacy (the page is `/legal/privacy`; there is no `/privacy`). It is marked draft until counsel signs off (`LEGAL_REVIEWED`), so confirm that before you submit.                                                          |
| Account deletion URL | https://nivasgo.com/delete-account (public, no login; added in this PR)                                                                                                                                                                              |

## App access

Part of the app is behind a login (bookings, owner console). Choose "All or some functionality is restricted" and add
instructions (see `UPLOAD-CHECKLIST.md`, step "App access"). Passwords go only into the Play Console form, never into
the repo.

## Ads

No ads.

## Content rating (IARC questionnaire, category: "Utility, Productivity, Communication or Other" or the closest

Play offers for a property-search app)

| Question                                         | Answer                                                                                                                                                           |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Violence, blood, fear, sexual content, profanity | No to all                                                                                                                                                        |
| Controlled substances (drugs, alcohol, tobacco)  | No                                                                                                                                                               |
| Gambling or simulated gambling                   | No                                                                                                                                                               |
| User-generated content                           | Yes: property reviews and complaints. Reviews are checked before they are published, reported ones can be removed with a reason, and people can report a review. |
| Users can interact or exchange content           | Reviews (moderated) and booking requests to owners; no chat, no public profiles                                                                                  |
| Shares the user's location with other users      | No (location stays on the phone)                                                                                                                                 |
| Allows purchases of digital goods                | No                                                                                                                                                               |
| Targets or appeals to children                   | No                                                                                                                                                               |

Expected result: Everyone / 3+ (Play and IARC decide).

## Target audience and content

- Target age group: 18 and over only (tenants are students and workers who rent a bed, owners are adults).
- Not designed for children; no "appeals to children" content.
- Not a news app, not a government app, not a COVID-19 app, no health features.

## Data safety

Everything below is collected to run the service. Nothing is sold. Nothing is used for advertising. Data goes to
NivasGo's own servers in India (AWS ap-south-2). Messages go through service providers acting for NivasGo (SMS, email,
WhatsApp, push) as processors: these are not "sharing" under Play's definition.

Top-level questions

| Question                                     | Answer                                                                                                     |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Does the app collect or share user data?     | Yes, collects                                                                                              |
| Is all data encrypted in transit?            | Yes (HTTPS only; the store build refuses plain HTTP)                                                       |
| Can people ask for their data to be deleted? | Yes: in the app (Account, Your data, Delete my account and data) and at https://nivasgo.com/delete-account |

Data types (collected = yes; shared = no; each "required" unless said; purpose: App functionality, plus Account management where noted)

| Play category and type                     | What it is in NivasGo                                                                                                                                                                                                                         | Required?                               | Purpose                               |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- | ------------------------------------- |
| Personal info: Name                        | Account name; tenant name on a booking; resident names (owners)                                                                                                                                                                               | Yes                                     | App functionality, Account management |
| Personal info: Email address               | Log in, verify link, receipts                                                                                                                                                                                                                 | Yes                                     | App functionality, Account management |
| Personal info: Phone number                | Contact number; owners call about visits; login code to a mobile only where switched on                                                                                                                                                       | Yes                                     | App functionality, Account management |
| Personal info: Address                     | Owners record a resident's permanent address for the police register                                                                                                                                                                          | Optional (owners)                       | App functionality, Compliance         |
| Personal info: Other info                  | Occupation or institute on a booking, ID type with the masked number (never a full Aadhaar number), emergency contact                                                                                                                         | Optional (owners, tenants on a booking) | App functionality, Compliance         |
| Financial info: Purchase history / Other   | Payment records: amount, status, receipt reference. Payments are made by UPI to the owner or online through the gateway; NivasGo never sees card or UPI PINs.                                                                                 | Yes (when paying)                       | App functionality                     |
| Photos and videos: Photos                  | Weekly CCTV check photo, move-in documents (masked ID), listing photos (owners), review photos. Location data is stripped.                                                                                                                    | Optional                                | App functionality                     |
| Location: Approximate / Precise location   | NOT COLLECTED. "Places near me" and "Distance from: Use my location" read the position on the phone only to pick the nearest public area; it is never sent. Say so in the Data safety form: data processed only on device is not "collected". | n/a                                     | n/a                                   |
| App activity: In-app search history        | Searches are sent as queries to find places (no account link in public search); recent places stay on the phone                                                                                                                               | Yes                                     | App functionality                     |
| App activity: Other user-generated content | Reviews, complaints, booking and visit notes                                                                                                                                                                                                  | Optional                                | App functionality                     |
| Device or other IDs                        | A random device id (offline queue, guests) and, if notifications are on, a push token                                                                                                                                                         | Yes                                     | App functionality                     |
| App info and performance                   | Not collected beyond server logs without personal data. No third-party crash or analytics SDK in the app.                                                                                                                                     | n/a                                     | n/a                                   |
| Messages                                   | In-app notifications and the messages NivasGo sends you (not your private messages)                                                                                                                                                           | Yes                                     | App functionality                     |

Not collected: health and fitness, contacts, calendar, audio, files and docs outside what you pick, web browsing, advertising
IDs, biometrics (the biometric permissions are removed from the build).

Security practices: data encrypted in transit; deletion request mechanism available; follows the Families policy: no
(not for children).

## Government apps, financial features, health

- Financial features: the app lets people pay a booking amount and rent to the property owner by UPI or online. It is not
  a bank, loan or investment app. Pick "Payments" features only as Play's form asks; NivasGo does not hold funds.
- Health apps declaration: no. News: no. COVID-19: no.

## Permissions declarations

None of the sensitive permission forms apply (no background location, no SMS or call log, no all-files access).
Camera, location (while using) and notifications are runtime permissions asked at the moment of use. Details in
`PERMISSIONS.md`.

## Not covered here

Push notifications through Expo push tokens need an Expo project id (EAS), which is not set up (no Expo account). Until
FCM is wired directly, the app asks for the notification permission but a phone will not get a token.
