# Schedule visit from any account; dates in the screen language — 2026-12-11

Local stack from branch `feature/visits-any-account-locale-dates`, web at 360 px, Telugu. Script:
`packages/e2e/shots/visits-dates.shots.ts`.

| Shot                                      | What it shows                                                                                                         |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `1-te-360-own-property-visit-refused.png` | Owner Ramesh schedules a visit at his own Cyber Heights → reason "మీ సొంత ప్రాపర్టీలో మీరు సందర్శన షెడ్యూల్ చేయలేరు."               |
| `2-te-360-visit-elsewhere-sent.png`       | Same owner at Indigo Co-living (another operator) → sent, VS-YRGMZ4, "12 డిసెం, శని, 10:00 AM".                          |
| `3-te-360-owner-plan-billing.png`         | Owner Plan & billing in Telugu (Free plan, so no dates on the page; `formatFullDate` te is covered by the i18n test). |
| `4-te-360-admin-audit.png`                | Admin audit log: "12 డిసెం, శని, 6:47 AM".                                                                               |

The full-page billing shot shows the fixed bottom bar in the middle; that is the capture, not the page.
