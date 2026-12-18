# Legal texts: changes waiting for counsel review

The legal pages (`/legal/terms`, `/legal/privacy`, `/legal/refunds`) are drafts until counsel signs off
(`LEGAL_REVIEWED=true` removes the draft banner). Each change below kept the meaning and is listed for counsel
to confirm.

## December 2026: umbrella words instead of "PG"

The product lists PGs, hostels, co-living and student housing, so the legal texts no longer say "PG" for all
of them. Wording only; the versions (`TERMS_VERSION`, `PRIVACY_NOTICE_VERSION`, refunds `2026-12-v1`) were
**not** bumped, so nobody is asked to accept again. Counsel to confirm that a wording change like this does
not need a new version.

| Key                  | Was                                                                                             | Now                                                                                                  |
| -------------------- | ----------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `legal.terms.intro`  | "… residents, and PG owners and their teams."                                                   | "… residents, and property owners and their teams."                                                  |
| `legal.terms.s1.p`   | "… find beds in PGs and hostels in Telangana and Andhra Pradesh … does not own or run any PG …" | "… find beds in places to live in Telangana and Andhra Pradesh … does not own or run any property …" |
| `legal.terms.s3.p`   | "Owners describe their PGs …"                                                                   | "Owners describe their properties …"                                                                 |
| `legal.terms.s4.p`   | "The PG's address and phone …"                                                                  | "The property's address and phone …"                                                                 |
| `legal.terms.s6.p`   | "Owners must run their PG lawfully …"                                                           | "Owners must run their property lawfully …"                                                          |
| `legal.terms.s7.p`   | "Only people who actually stayed can review a PG."                                              | "… can review a place."                                                                              |
| `legal.terms.s9.p`   | "… owners … run the PGs … the condition of a PG …"                                              | "… run the properties … the condition of a property …"                                               |
| `legal.privacy.s3.p` | "… or when a PG moves you in …"                                                                 | "… or when an owner moves you in …"                                                                  |
| `legal.privacy.s4.p` | "Public pages show only a PG's locality … A PG's staff see …"                                   | "… a property's locality … A property's staff see …"                                                 |
| `legal.refunds.s4.p` | "… agreed between you and the PG."                                                              | "… agreed between you and the owner."                                                                |

Telugu: the same ten keys, PG → ఆస్తి / ఆస్తిని / ఆస్తులను, యజమాని where the owner is meant, నివాసాలలో
for "in places to live". Also for the native Telugu review (`packages/i18n/REVIEW-te.md`).

## December 2026: unconfirmed listings leave search at 14 days, not 7 (#75)

Srini's decision: tenants see a warning that availability may be out of date after 7 days without the owner
confirming beds; the listing leaves search after 14. This changes what the terms say, not only the words, but
the texts are still drafts that nobody has accepted in production, so `TERMS_VERSION` was **not** bumped.
Counsel to confirm; bump it before launch if counsel wants this treated as a new version.

| Key                | Was                                                                   | Now                                                                                                                                                                           |
| ------------------ | --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `legal.terms.s3.p` | "… a listing that is not confirmed for 7 days is hidden from search." | "When beds are not confirmed for 7 days, tenants see a warning that availability may be out of date; after 14 days the listing leaves search until the owner confirms again." |

Telugu: the same key, same meaning (in `packages/i18n/REVIEW-te.md`). The owner help answer
`help.a.update-availability.summary` says the same in en + te.

## Also for counsel

- The "Summary in plain words" boxes at the top of each document (`legal.<doc>.summary.*`) are new. They
  restate the document and say the full text is what applies.
- Grievance timelines (`legal.grievance.times`) are shown as "to confirm with counsel".

## December 2026: privacy notice in Hindi (draft)

Move-in consent can now be asked in Hindi (English, Telugu and Hindi). The Hindi text is a **draft that needs
review by a native Hindi speaker and by counsel** before it is relied on. Consent version and timestamp rules
are unchanged; only the language set grew. `PRIVACY_NOTICE_VERSION` stays unchanged: Srini's decision (18 Dec 2026) is that en, te and hi carry the same content, so one version covers all three. Each consent now also stores
the language the notice was shown in (`residents.consent_language`, migration 087), next to version and timestamp,
and the consent audit row carries it. Counsel to confirm this approach (one version, language recorded per
consent).

| Where                                                                        | What                                                                                        |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `CONSENT_HI` in `apps/api/app/notifications/catalog.py`                      | The notice summary sent with the consent code (SMS/WhatsApp; DLT/Meta registration pending) |
| `invite.page.noticeTitle`, `invite.page.notice` in `packages/i18n/src/hi.ts` | The notice on the resident's invite page                                                    |
| `legal.privacy.*` in `packages/i18n/src/hi.ts`                               | The full privacy policy page in Hindi                                                       |

All are listed in `packages/i18n/REVIEW-hi.md` (status "draft, needs native review").
