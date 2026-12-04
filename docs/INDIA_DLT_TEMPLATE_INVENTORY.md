# India DLT and WhatsApp template inventory

Every SMS sent in India must match a template registered on a DLT platform (TRAI), and every WhatsApp
business-initiated message must match an approved WhatsApp template. The source of truth for our texts is
`apps/api/app/notifications/catalog.py` (66 SMS and 70 WhatsApp templates today, en + te). Provider ids
there are still `PLACEHOLDER…` until registration.

> The full inventory (every event, channel, language, variables, category and DLT content type) is the
> next docs item in the review queue. This file starts with the changes that must be (re-)registered.

## Re-register: product-language change (brand upgrade, section 4)

NivasGo lists places to live (PGs, hostels, co-living, student housing), so "PG" is no longer the umbrella
word. These templates changed text; register the new text (or re-register if the old one was submitted).

| Event                | Channels                                         | Languages | Provider id(s) in catalog.py                                                    | Old text (part)                                          | New text (part)                                                   | Status      |
| -------------------- | ------------------------------------------------ | --------- | ------------------------------------------------------------------------------- | -------------------------------------------------------- | ----------------------------------------------------------------- | ----------- |
| `rent.reminder`      | sms_dlt, whatsapp                                | en, te    | `PLACEHOLDER-DLT-RENT-REMINDER-EN/TE`, `PLACEHOLDER_rent_reminder_v1`           | "Please pay the PG." / "దయచేసి PGకి చెల్లించండి."               | "Please pay the owner." / "దయచేసి యజమానికి చెల్లించండి."                   | re-register |
| `upload.quarantined` | sms_dlt, whatsapp (email, push: no registration) | en, te    | `PLACEHOLDER-DLT-UPLOAD_QUARANTINED-EN/TE`, `PLACEHOLDER_upload_quarantined_v1` | "…or for your PG failed our virus check…" / "…మీ PG కోసం…" | "…or for your property failed our virus check…" / "…మీ ప్రాపర్టీ కోసం…" | re-register |

## New: register

| Event               | Channels                                         | Languages | Provider id(s) in catalog.py                                                  | Text                                                                                                                                                                            | Variables                  | Status   |
| ------------------- | ------------------------------------------------ | --------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- | -------- |
| `waitlist.bed_open` | sms_dlt, whatsapp (email, push: no registration) | en, te    | `PLACEHOLDER-DLT-WAITLIST_BED_OPEN-EN/TE`, `PLACEHOLDER_waitlist_bed_open_v1` | "NivasGo: a bed is available at {property} ({room}). Request to book before it goes: {link}" / "NivasGo: {property} ({room})లో బెడ్ ఖాళీ అయింది. అది పోకముందే బుక్ చేయమని అభ్యర్థించండి: {link}" | property, room, link (URL) | register |

"Notify me" on a full room type (part A2): sent when a bed opens, at most 3 times per request; a request
expires after 60 days. Category: service (transactional, the person asked for it). DLT content type:
service-implicit.

## Proposed, waiting for Srini (privacy notice)

`resident.consent_code` is the privacy notice a resident agrees to at move-in, so its wording is not
changed without your OK. It still says "The PG and NivasGo keep…".

| Event                   | Channels          | Languages | Provider id(s)                                                       | Proposed new text (part)                                                                                                                                                                                                                         | Status                           |
| ----------------------- | ----------------- | --------- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------- |
| `resident.consent_code` | sms_dlt, whatsapp | en, te    | `PLACEHOLDER-DLT-CONSENT-EN/TE`, `PLACEHOLDER_resident_consent_code` | "The property and NivasGo keep your name, phone, masked ID, address and emergency contact for the resident register required by police. Give this code only to the property's staff in front of you." / "…ప్రాపర్టీ మరియు NivasGo…ప్రాపర్టీ సిబ్బందికి మాత్రమే…" | waiting for OK, then re-register |
