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

## Also for counsel

- The "Summary in plain words" boxes at the top of each document (`legal.<doc>.summary.*`) are new. They
  restate the document and say the full text is what applies.
- Grievance timelines (`legal.grievance.times`) are shown as "to confirm with counsel".
