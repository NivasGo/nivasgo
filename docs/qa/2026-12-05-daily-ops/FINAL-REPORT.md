# Fixes from the on-screen check + Daily operations & money: final report

This report covers two requests from Srini:

1. The fixes from the on-screen check of the 2026-12-05 batch: items 1–7 and the 9 walk follow-ups.
2. "Daily operations & money" for owners (ADR 0032).

Everything ran locally. Each PR was merged with a merge commit after every CI check had finished green (H2), Maestro included, and after its screens were checked at 390 and 1366 on the local stack. All screenshots are captures of the running code (H1) and are named `local-fresh-*`:

- items 1–7: `docs/qa/2026-12-05-fixes/`
- follow-ups: `docs/qa/2026-12-05-followups/`
- daily operations: this folder

## Merged

| PR   | What                                                                                                              | Merge commit |
| ---- | ----------------------------------------------------------------------------------------------------------------- | ------------ |
| #113 | ADR 0032 daily operations and money; APPROVED.md rows for the new screens                                         | 7215e2e      |
| #114 | Item 1: features and limits per plan (admin Plans tab, owner Plan & billing compare list; repeated labels gone)   | 307eb8e      |
| #115 | Items 2, 3, 7: owner Account page; password and new-device notices by email/push; login spacing; admin in English | 33ea71f      |
| #116 | Item 4: only +91 9000xxxxxx test numbers, with a CI guard                                                         | 8b49bb3      |
| #117 | Items 5, 6: Price check for a hypothetical owner; an area rule needs all of an owner's places inside (ADR 0031)   | 7e55640      |
| #118 | Follow-ups 1–5: move-in prefill (full name, deposit), move-out settlement + PDF, ID label, Residents at 390       | 59e427a      |
| #119 | Follow-ups 6–9: "per bed / month", menu "Today" in IST, stable seed slugs, runbook; no "Choose Free" on own plan  | 8b8b9a0      |
| #120 | Income & expenses (money book), migration 048                                                                     | ebfa097      |
| #121 | Tasks: starter and system tasks, migration 049                                                                    | 5cd1673      |
| #122 | Staff, salaries, advances, expense claims, migration 051                                                          | c3f2862      |
| #123 | Owner Today dashboard                                                                                             | 3af7e3a      |
| #124 | Complaints & maintenance, open complaints on Today, migration 052                                                 | caa37d4      |

Nothing is waiting to merge. Srini's instruction was "nothing waits for my OK".

Several of these PRs touch areas where CLAUDE.md normally wants Srini's explicit OK, so he may want to confirm them after the fact:

- **#115:** account notices.
- **#121, #122, #124:** new permissions on roles: `tasks.*`, `book.*`, `staff.manage`, `expenses.*`, `complaints.*`.
- **#124:** residents' complaint photos, which are private files.
- **#120, #122:** the owner's money book.

## What I saw on screen

### Fixes

- **Plans (#114):**
  - Admin cards: Free ₹0, Basic ₹199, Standard ₹399, Pro ₹799, each with feature boxes and limits for properties, beds and warden/staff accounts.
  - The owner Basic card reads "Everything in Free, plus: Pending rent reminders by WhatsApp and SMS · Police register and compliance papers · Beds: up to 60".
  - The limits are shown, not enforced.
- **Price check (#117):**
  - **Krishna Residency Group** (places in Vijayawada and Hyderabad): "Not all of the owner's places are in this area", so ₹399 stays.
  - **Hypothetical owner** (Vijayawada, Benz Circle, Small, joined 10 Jan 2027): ₹0 and "No charge until 9 Apr 2027".
- **Accounts (#115):**
  - The owner sets a password at /owner/account, with the owner nav.
  - Why the password notice never reached Mailpit: a first password sent no notice at all, and a changed one went by SMS. Mailpit now receives "Your NivasGo password was set" and "…was changed".
  - The admin console opens in English even when the public site is set to Telugu.
- **Settlement (#118):** after move-out, the resident panel shows:
  - rent paid ₹2,000;
  - deposit held ₹9,000, minus "Broken cupboard lock" ₹500, refund by UPI ₹8,500;
  - "Deductions + refund = deposit held";
  - English and Telugu PDFs.

  At 390, Residents are cards (nothing cut off) and the ID reads "Aadhaar (masked) · XXXX-XXXX-4321".

- **Search (#119):** cards read "From ₹6,000 per bed / month, meals included". A listing keeps its link after a re-seed, and the request page returns 200.

### Daily operations & money (Ashoka Men's PG)

- **Income & expenses:**
  - Cash in hand ₹32,625; last count ₹50 extra.
  - Bank & UPI ₹68,091.
  - Deposits held ₹59,000, marked "not income and not in profit".
  - Profit this month ₹21,055 (₹43,900 received − ₹22,845 spent).
  - Rent rows link to their receipts and are never copied.
  - A reversed duplicate shows its reason.
  - 2 bills to pay ₹15,900.
  - Reports download as PDF and CSV.
- **Staff:**
  - Four people.
  - Paying Ramu ₹5,500 with ₹500 held back gave MB-YCRA4S and cut his advance to recover from ₹1,000 to ₹500.
  - Approving the ₹640 claim put it in the book as MB-ASCCDB.
- **Tasks:**
  - The Today, Upcoming and Done tabs work.
  - System tasks carry their reason, e.g. "Collect overdue rent: 2 residents have rent pending for more than 5 days: ₹16,000 in all".
  - Wardens can add and assign tasks.
- **Complaints:**
  - A resident raises one with a photo and follows Open → Assigned → In progress → Resolved, and can reopen within 7 days.
  - The owner logged a repair cost of ₹450 (Ravi Plumbing) into the book.
  - Staff see room numbers only.
- **Today, 1366:**
  - Record rent / Add expense / Add task.
  - Received ₹30,000 and spent ₹740 today; cash in hand ₹4,325.
  - Pending rent ₹16,000; 4 beds available.
  - Bills to pay; 1 claim waiting.
  - Tasks: 3 due today, 1 overdue.
  - Open complaints: 3, oldest first (Internet · Room 102 · open 5 days).

  At 390 everything is stacked with nothing cut off; Telugu was checked at 390. Wardens see no claims, Staff, Reports or Billing.

The figures differ between screenshots because they were taken at different moments on one shared local stack. Tests prove that Today equals the Income & expenses figures.

## Could not finish or check

- **App screens:** no screenshots. The app has no web build (adding `react-native-web` is a dependency change). App screens are covered by typecheck, lint, unit tests and CI's Android Maestro run.
- **Staff:** the seed has no staff login, so staff screens were not captured.
- **Food menu:** the IST "Today" tag is proven by a unit test only.
- **Plan limits:** shown but not enforced. Several demo owners on Free are already over them; enforcing needs Srini's call on existing owners.
- **Go-live items:**
  - register the new DLT/WhatsApp templates (`account.password_set`);
  - the real subscription gateway (paid service);
  - CA confirmation of SAC 998315 and the GST state.

## Follow-ups

1. Receipt photo in the app's claim approval list.
2. An all-properties view of claims.
3. Linking a staff member to a user login on screen.
4. Optional monthly salary posting per person.
5. Undo "Mark done" on tasks.
6. A date picker for tasks in the app.
7. A staff login in the seed, plus a Maestro step for the complaints card on Today.
8. Seeded residents show "Deposit held ₹0" on the Residents list (seed data).
9. Date inputs show the browser's US format (12/01/2026).
10. Account buttons stretch full width at 1366.
11. Native review of the new Telugu in REVIEW-te.md.
