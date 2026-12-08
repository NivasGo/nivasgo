# 0032 — Daily operations and money: money book, staff, tasks, complaints, Today

- Status: Accepted (Srini, request 2026-12-05)
- Date: 2026-12-05
- Related: CLAUDE.md "the database is the rule engine", [0015](0015-notifications.md)
  (messages), [0027](0027-readable-references.md) (references), [0029](0029-permissions-and-scope.md)
  (permissions), [0031](0031-owner-pricing.md) (what owners pay us; this ADR is about the owner's own money)

## Context

Owners run a place to live from a notebook and WhatsApp: what came in, what went out, how much cash is in the
drawer, what the cook was paid, which tap is still leaking. NivasGo already holds the rent side (the
append-only `ledger_entries`, receipts, Pending rent). Owners want the rest in one place, on the phone first,
with exports their accountant can use. It must stay a **simple money book**: no double-entry accounting and no
GST filing.

## Decision

### 1. Money book (one book per property, plus all properties)

- **`book_entries`**, append-only like `ledger_entries`: a trigger refuses UPDATE and DELETE; a correction is
  a `reversal` row with a reason (≥ 5 characters) pointing at the original (unique, so once only). Amounts
  are integer paise > 0; `direction` is `in` or `out`; `method` is cash, upi, bank or card; `entry_date` is
  the IST day. Optional: vendor, note, receipt photo (an upload with purpose `receipt_photo`, private bucket,
  `app/photos.py`, opened only through `GET /v1/files/{id}`), staff member, complaint, recurring due. Every
  entry has a readable reference `MB-` (ADR 0027).
- **Rent and booking amounts are never copied.** Money already in `ledger_entries` (rent payments, deposits
  received, deposit deductions and refunds) and booking amounts paid through the gateway appear in the book
  through a view (`money_book`) that unions them with `book_entries`, each row linking to its source
  (receipt, PY- reference). They are corrected only where they were recorded (the rent ledger).
- **Categories** (`book_categories`): built-in money-out categories (groceries/mess, electricity,
  water/tanker, internet, gas, salaries, repairs, cleaning, rent/lease to the building owner, taxes/fees,
  other) and money-in categories (laundry, extra electricity, parking, food for guests, other income),
  translated in `@nivasgo/i18n`. Owners add their own (a name they type, shown as typed); they can hide
  their own categories but not delete them once used.
- **Deposits are not income.** Deposits held are a separate figure (sum of `stay_balances.deposit_held_paise`)
  and the book shows deposit movements in their own section. A move-out refund already posts
  `deposit_refund` to the rent ledger; the view shows it in the book automatically. Deposits never count in
  profit; deductions kept at move-out do count as money in.
- **Recurring expenses** (`book_recurring`: category, amount, day of month or weekly, property, method,
  vendor). The worker posts each one as a **bill to pay** (`book_bills`; named "bills" because the wording
  table reserves "dues" and the API contract test bans it) on its day. The owner marks a bill paid (which
  writes a `book_entries` row pointing at the bill) or skips it with a reason. Bills are a to-pay list, not
  money; only paid entries move balances.
- **Cash and bank.** Two accounts per property: cash, and bank (UPI, bank and card). An opening balance per
  account (`book_openings`, append-only; a newer opening replaces the older one from its date). Running
  balance = opening + money in − money out since then. A daily **cash count** (`cash_counts`, append-only)
  stores what was counted next to what the book expected; the difference is shown, never auto-corrected.
- **Reports**: today, this month or a custom range; money in, money out, profit = money in − money out
  (deposits excluded); per category and per property; PDF (`app/pdf.py`) and CSV download, both audit-logged.
  A monthly summary email goes to the owner through `notify()` on the 1st (IST), email only.

### 2. Staff

- **`staff_members`** (operator, property, name, job: cook, cleaner, warden, security, other; monthly salary in
  paise; joined on; active). A staff member may be linked to a user who has a warden/staff grant, but app
  access stays as today (`role_grants`, ADR 0013). A staff member's phone is optional and shown only to the
  owner.
- **Salary and advances** are money-book entries (category salaries) tagged with the staff member and a kind
  (`salary` or `advance`). Advances given minus advances recovered (a salary entry may record a recovery)
  is shown per person.
- **Monthly salary posting** (optional, per person, off by default; Srini, daily-ops follow-ups 2026-12-08):
  "Post salary as a bill each month" with a day of the month (29–31: the last day of shorter months) and how
  the salary is usually paid. It is a `book_recurring` row in Salaries that carries `staff_member_id`
  (migration 060: one per person, monthly, at the person's property; the database checks it), so the worker
  posts it as a **bill to pay** like any recurring expense, at most one a month even after the day moves. It
  is never paid on its own. Marking the bill paid (owner only: `staff.manage`; a warden sees it but can't pay
  it) writes the person's salary entry (`staff_kind = 'salary'`, tagged with them), dated the day it is paid,
  as paying from Staff does. The amount follows the salary; the posting pauses when the person leaves or has
  no salary; turning it on again starts from that day. Every change is audit-logged (`staff.salary_posting`).
- **Staff-submitted expenses** (`expense_claims`): staff and wardens with the app can submit an expense
  (amount, category, receipt photo, note). Nothing reaches the book until the owner approves; approving
  writes a `book_entries` row pointing at the claim; rejecting needs a reason that the submitter sees. The
  owner's claims list covers one property or all of them (each row names its property), filters by status
  and pages with a cursor; the receipt shows as a thumbnail that loads through `GET /v1/files/{id}` (checked,
  audit-logged, a link of at most 5 minutes) each time it is shown (daily-ops follow-ups 2026-12-08).

### 3. Tasks

- **`tasks`** per property: title, due date, assignee (an owner/warden/staff user of that operator), repeat
  (none, daily, weekly, monthly), status open or done; completing a repeating task creates the next one.
- **Starter tasks** for a new property, with titles from `@nivasgo/i18n` (shown in the reader's language):
  Confirm beds today (daily), Collect pending rent (monthly), Pay electricity bill (monthly), Water tank
  cleaning (monthly), Fire extinguisher check (monthly), Police verification for new residents (weekly).
- **System tasks**, made by the worker and closed by it when the reason goes away, each with a reason line:
  rent overdue, bed hold expiring, licence expiring within 30 days, resident on notice, police verification
  pending. A unique `system_key` keeps one open task per cause.

### 4. Complaints and maintenance

- **`complaints`**: raised by a resident with a current stay (matched by their verified mobile, as reviews
  do) from the app or web, or by the owner/warden for them. Category (water, electricity, plumbing,
  furniture, cleaning, food, internet, safety, other), description, optional photo (private bucket, through
  `app/photos.py`). Reference `CP-`. Status: Open → Assigned → In progress → Resolved → Closed (or Reopened by
  the resident within 7 days); every change is a row in `complaint_events` with who and when, and the
  resident sees the same timeline. Assignee: an owner/warden/staff user of that operator.
- A **repair cost** can be recorded from the complaint as a money-book entry (category repairs) linked to it.
- Residents see only their own complaints; staff see the complaints assigned to them with the room number,
  never the resident's personal data.

### 5. Today (owner dashboard, phone first)

Three big actions at the top on phones: **Record rent**, **Add expense**, **Add task**. Then **Needs you now**
(Srini, owner experience pass 2026-12-07): one list, ordered by urgency, each item with its action, from
`GET /v1/owner/today` (`needs_you_now`; each kind only with the permission its action needs, so staff never
see it and wardens see what they may act on):

1. Requests waiting for a reply (visits and booking requests), the nearest reply deadline first, with the
   countdown: **Accept** (booking) or **Confirm** (visit), **Decline** (with a reason).
2. Residents who haven't paid, the longest unpaid first (the oldest month not fully paid): **Record rent**, and
   **Remind all on WhatsApp** (the existing once-a-day reminder to everyone with Pending rent).
3. Overdue tasks, then tasks due today: **Done**.
4. Open complaints, the oldest first, room only: **Assign** (open or reopened) or **Open**.
5. Once a day, **Confirm beds are up to date**; it leaves the list once confirmed today (IST).

At most five of each kind, with "N more" and a link to the full page. Then the money summary: Pending rent,
received and spent today, cash in hand (expected and last count), and beds available; then bills to pay,
expense claims, the Safe Stay badge, the waitlist and this week. The plan-limit warning is not on Today
(Plan & billing and a weekly reminder, ADR 0031 §11).

### 6. Access (`app/permissions.py`)

| Permission          | owner | warden | staff                  | tenant |
| ------------------- | ----- | ------ | ---------------------- | ------ |
| `book.read`         | ✓     | ✓      |                        |        |
| `book.write`        | ✓     | ✓      |                        |        |
| `book.reverse`      | ✓     |        |                        |        |
| `book.manage`       | ✓     |        |                        |        |
| `expenses.submit`   | ✓     | ✓      | ✓                      |        |
| `expenses.approve`  | ✓     |        |                        |        |
| `staff.manage`      | ✓     |        |                        |        |
| `tasks.read`        | ✓     | ✓      | ✓ (assigned to them)   |        |
| `tasks.manage`      | ✓     | ✓      |                        |        |
| `complaints.manage` | ✓     | ✓      | ✓ (assigned, no names) |        |
| `complaints.raise`  |       |        |                        | ✓      |

`book.manage` covers categories, recurring expenses and opening balances. Profit reports use the existing
`reports.read` (owner). All operator data loads through `load_property` (404 for another operator); every
write, reversal, approval, export and staff change writes `audit_log`.

### 7. Messages

In-app first: the dashboard and the complaint timeline are where people see changes. Push (`push_expo`) and
email through `notify()` for: a complaint raised (owner/warden), a complaint update (resident), an expense
claim to approve (owner), an expense claim answered (submitter), a due expense today (owner), the monthly
summary (owner, email). **No SMS** for these; SMS stays for codes and bookings.

## Consequences

- One place for an owner's money without a second copy of rent: the view keeps the rent ledger the only
  source of rent and deposits.
- Append-only entries and cash counts make the book trustworthy for an accountant and for disputes between
  owner and warden.
- Not double-entry: there are no accounts payable, accruals or GST. Exports are plain CSV/PDF per entry and
  per category, which accountants can import.
- New readable prefixes MB- and CP-; new upload purposes `receipt_photo` and `complaint_photo`.
