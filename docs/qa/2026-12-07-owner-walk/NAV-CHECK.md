# Owner navigation check

Run 2026-12-07 20:48 UTC against http://localhost:3200 as the seed owner of
Ashoka Men's PG (`packages/e2e/shots/nav-check.shots.ts`). Each cell: taps from Today · every tap target and
the goal visible without scrolling. A daily task taking more than 2 taps fails.

| Task                   | Daily | 390×844                         | 768×1024 | 1366×768                        |
| ---------------------- | ----- | ------------------------------- | -------- | ------------------------------- |
| Record rent            | yes   | 1 · yes                         | 1 · yes  | 1 · yes                         |
| Add expense            | yes   | 1 · yes                         | 1 · yes  | 1 · yes                         |
| This month's profit    | yes   | 1 · yes                         | 1 · yes  | 1 · yes                         |
| Find resident "Mahesh" | yes   | 1 · no (goal below the fold)    | 1 · yes  | 1 · yes                         |
| Pay staff "Ramu"       | no    | 3 · no (tap 3 needed scrolling) | 2 · yes  | 2 · no (tap 2 needed scrolling) |
| Plan & billing         | no    | 2 · yes                         | 1 · yes  | 1 · no (tap 1 needed scrolling) |

**Passed:** every daily task takes 2 taps or fewer.

## Accept a request on a phone (390×844), and which bed was held

Run 2026-12-07 against the same stack, freshly seeded, as the seed owner at Sri Sai Ladies Hostel
(`packages/e2e/shots/owner-accept.shots.ts`, `ACCEPT_PHASE=after`).

| Step                                                | Taps from Today | Seen on screen                                                                     |
| --------------------------------------------------- | --------------- | ---------------------------------------------------------------------------------- |
| Today's item                                        | 0               | "Demo · IT employee · 2 sharing · ₹9,000", Request to book · reply countdown · BK- |
| Accept                                              | 1               | Sheet: Who, Room and rent (per bed / month), Move-in, bed 101 A "Suggested" chosen |
| Accept & hold 101 A                                 | 2               | Toast "Bed 101 A held for Demo for 24 h; asked to pay ₹2,000" with Undo (10 s)     |
| Which bed is held: Requests (Residents tab, 1 more) | 3               | Card "Accepted (bed held)", "Held for booking 101 A", phone now shown              |
| Which bed is held: Bed map                          | 3               | Room 101, bed A "Held for booking"                                                 |

Undo was also tried (Telugu 390 and English 1366): the toast changed to "Undone: Demo's request is waiting for
your answer again." and the request was back on Today with Accept. Screenshots: `after/local-fresh-after-*.png`;
before: `before/local-fresh-before-*.png`.
