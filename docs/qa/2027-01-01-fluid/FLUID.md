# Fluid UI and public links/forms check (2027-01-01)

Local stack, seed demo accounts only. Checker: `packages/e2e/shots/fluid.shots.ts` (links and forms:
`links.shots.ts`). Widths 320, 360, 390, 768, 1024, 1366, 1920, and 200% zoom as 683x384 (of 1366) and 960x540
(of 1920), in en and te. It flags: page wider than the window, clipped text, text off screen, overlapping text,
labels spilling out of buttons, text under 13px. A source search found no hard-coded px font sizes.

## Fixed

| Where                                       | Problem                                          | Fix                                                                      |
| ------------------------------------------- | ------------------------------------------------ | ------------------------------------------------------------------------ |
| Dropdowns (payments resident, cash, budget) | chosen value cut with "…"                        | value wraps                                                              |
| City picker                                 | city name cut at 320, and logged in at 1366 (te) | less padding on phones, pin hidden under 360px, never shrinks on desktop |
| Listing page, phone bottom bar              | room type cut off                                | wraps; button keeps at most half                                         |
| Search sort chip, 200% zoom                 | label spilled out                                | chip no longer shrinks; chip group wraps                                 |
| Home search, budget (te, 1024)              | value cut / over its label                       | field grows                                                              |
| Owner Today (te, 320)                       | reply countdown pushed the page sideways         | line can break before it                                                 |
| Admin, police orgs (320)                    | "Remove officer" spilled / page wider (te)       | button takes its own line                                                |
| Help "Move-out and deposit" (en, te)        | link to /owner/move-out was a 404                | links to /owner/residents                                                |

The owner header's property name stays on one line with "…" (approved design; the full name is in its menu),
and the checker skips it.

## Results by page, width and language

RESULTS

Pages not reached (no seed data or no link): /complaints/_, /listing/_/reviews, /payment/* (and upi, checkout),
/pay/simulated/_, /reviews/new/_, /owner/move-out/_, /authority/requests/_. Token pages (/i, /r, /pay) were
checked in their bad-link state only.

## Links and forms (public, logged out)

- Links: 250 internal pages opened (crawl capped at 250); one 404 (above, fixed). No external links found. No
  link without a target, no missing anchor.
- Sent, each with its success screen and its email in Mailpit: contact, grievance, sign-up, forgot password,
  owner app waitlist, guest visit request, guest request to book. Log in works.
- Not sent: delete-account and report-a-problem (both need a login), help "was this useful".

## Not done

- Footer, legal, contact, delete-account files were not edited (another change owns them); no layout failure was
  found on them.
- Hindi was not checked. Screen states behind a tap (sheets, menus, error states) were not checked.
- 200% zoom is emulated by window width, not the browser's zoom control.
- Screenshots are from `next dev` (the round "N" badge is the dev tool); listing photos show as broken where the
  local stack's media port was not in the page's security policy.
