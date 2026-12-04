# India GST: what the code does, and what must be decided

Two parts, deliberately separated. Part 1 is what the code on branch `docs/india-payments-dlt-gst`
(= `main` at `401d862`) does today, read off the code with file and function names. Part 2 is the list
of questions that are legal or tax judgements, written so they can be sent to a chartered accountant
(CA) as they are.

**Nothing here is tax advice.** Where Part 2 describes the law, it is context for the CA, not a
conclusion. Every item marked **needs Srini / CA decision** is open.

All money is integer paise (`amount_paise`, `taxable_paise`, `tax_paise`, `platform_fee_paise`).

---

## PART 1 — IMPLEMENTED FACT

### 1.1 Who issues documents: the owner, not NivasGo

NivasGo does not sell accommodation. The supplier of the bed is the owner's business (`operators`), and
the code models it that way:

- **Money:** every online payment is a gateway order with a transfer (Razorpay Route) or split (Cashfree)
  of the whole amount, less a platform fee that is off, to the operator's own account at the gateway
  (`app/payments.py` → `create_order`; `app/integrations/payments.py` → `RazorpayRoute.create_order`,
  `CashfreeSplit.create_order`; ADR 0019). NivasGo never holds tenant money.
- **Documents:** the seller on every invoice and receipt is the operator: `seller_legal_name =
coalesce(operators.legal_name, operators.name)` and `seller_gstin = operators.gstin`, snapshotted at
  issue (`issue_ledger_document` in `014_payments.sql`). The PDF heads it "Issued by"
  (`app/pdf.py` → `document_pdf`, label `DOC_FROM`). NivasGo's name, GSTIN or address appears on no
  document.
- **Footer:** every document says "Computer-generated document; no signature needed. Payments made online
  settle directly to the PG's bank account." (`DOC_NOTE_EN` in `app/pdf_text.py`; Telugu likewise). The
  word "PG" there is the old umbrella word; the wording table wants "owner" or "property".

### 1.2 Which ledger rows get a document

Documents are issued by the database, in the same transaction as the ledger row, by the AFTER INSERT
trigger `ledger_entries_issue_document` → `issue_ledger_document()` (`014_payments.sql`):

| `ledger_entries.entry_type`                                     | Document            | PDF title (en / te)               |
| --------------------------------------------------------------- | ------------------- | --------------------------------- |
| `rent_due`                                                      | `invoice` (`INV/…`) | "Rent invoice" / "అద్దె ఇన్వాయిస్"      |
| `payment`                                                       | `receipt` (`RCT/…`) | "Payment receipt" / "చెల్లింపు రసీదు" |
| `deposit_received`                                              | `receipt` (`RCT/…`) | "Payment receipt"                 |
| `deposit_deduction`, `deposit_refund`, `adjustment`, `reversal` | **none**            | —                                 |

Consequences read off the code:

- A rent charge raised by `POST /v1/billing/run` (`run_billing`, `app/routers/ledger.py`) gets an invoice
  whether or not the owner is GST-registered.
- A **reversal** (a corrected charge or a refunded payment, `reverse_ledger_payment`) gets **no credit
  note**. The original invoice or receipt stands; the ledger shows the reversal.
- The **booking amount** gets its receipt only at move-in, when `credit_booking_amount` writes the
  `payment` row (`app/payments.py`). Between payment and move-in there is a paid `payment_orders` row and
  no numbered document.
- Payments the owner records by hand (`POST /v1/ledger/payments`) get receipts from the same series as
  online ones.

### 1.3 Numbering, as built on this branch

| Property       | As built                                                                                                                                                                                                                                      |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Format         | `INV/<fy>/<n>` and `RCT/<fy>/<n>`, `<fy>` = `2026-27`, `<n>` = 6 digits zero-padded: **`INV/2026-27/000001`**                                                                                                                                 |
| Length         | **18 characters**                                                                                                                                                                                                                             |
| Sequence scope | per **operator**, per **kind** (invoice / receipt), per **financial year** (April–March): `document_counters` primary key `(operator_id, kind, fy)`                                                                                           |
| Financial year | `financial_year()` of the **issue date in IST** (`now() AT TIME ZONE 'Asia/Kolkata'`), not the rent period: a March rent charge raised on 2 April is numbered in the new year                                                                 |
| Gaps           | none by design: the counter row is incremented (and locked) in the same transaction as the ledger insert, so a rollback rolls back the number too                                                                                             |
| Uniqueness     | `ledger_documents UNIQUE (operator_id, kind, number)`; `ledger_documents` is append-only (`forbid_ledger_mutation`)                                                                                                                           |
| Limit          | `lpad(n, 6, '0')` **truncates** above 999,999, so the 1,000,000th document of one kind for one operator in one year would collide with an earlier number and the ledger insert would fail. Not a practical risk for one owner; worth knowing. |

**Open PR #70** changes the format to `INV/26-27/000123` style (two-digit years, **≤ 16 characters**).
When #70 merges, this section changes to that format; nothing else in this page depends on it.

### 1.4 GST fields: present, never filled

`ledger_documents` (migration 014) carries a GST snapshot:

| Column              | Value today                                                                       |
| ------------------- | --------------------------------------------------------------------------------- |
| `sac_code`          | default `'996311'` (comment: "residential PG rent"); shown on invoices only       |
| `taxable_paise`     | the ledger amount                                                                 |
| `tax_rate_bps`      | default `0`; **no code sets it**                                                  |
| `tax_paise`         | default `0`; **no code sets it**. The PDF shows a GST line only if it is non-zero |
| `seller_gstin`      | `operators.gstin` (format checked by a regex CHECK), shown only if present        |
| `seller_legal_name` | `operators.legal_name`, else `operators.name`                                     |

**There is no API or screen to set `operators.legal_name` or `operators.gstin`.** Searching `apps/api`,
`apps/web` and `apps/admin` finds them only in the migration, the PDF and the SELECT that feeds it. Today
they can be set only directly in the database.

So on this branch: no GST is calculated, charged or shown on any document; every invoice is a plain rent
invoice with SAC 996311 and tax 0.

### 1.5 The platform fee: off

| What           | Where                                                                                                                                                                            |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Setting        | table `platform_fee_settings` (one row): `enabled = false`, `fee_bps = 0`, `applies_to = '{}'` (migration 014, `INSERT … DEFAULT VALUES`)                                        |
| Limits         | `fee_bps` 0–1000 (max 10%); `applies_to` ⊆ `booking_amount`, `rent`, `deposit`                                                                                                   |
| API            | `GET /v1/admin/platform-fee` (platform_admin, finance), `PUT /v1/admin/platform-fee` (platform_admin only; audit `platform_fee.set`); applies to orders created after the change |
| Calculation    | `app/payments.py` → `platform_fee()`: `(amount_paise × fee_bps + 5000) // 10000` (integer, half up); stored in `payment_orders.platform_fee_paise`                               |
| Effect         | the gateway transfer to the owner is `amount_paise − platform_fee_paise` (`create_order`); the payer still pays `amount_paise`. The fee stays in NivasGo's gateway account       |
| On refund      | full amount to the payer; Razorpay `reverse_all` / Cashfree `refund_splits` recover only `amount − fee` from the owner (`_call_refund`), so **NivasGo returns its own fee**      |
| GST on the fee | **none calculated**. No invoice, no document series, no seller details for NivasGo exist in the code                                                                             |

---

## PART 2 — BUSINESS / TAX DECISIONS (needs Srini / CA decision)

### Q1 — Is rent for a bed in a PG or hostel exempt from GST? **needs Srini / CA decision**

Context for the CA, not a conclusion: renting a "residential dwelling for use as residence" has long been
exempt (Notification 12/2017-Central Tax (Rate)); some advance rulings held that PGs and hostels are not
"residential dwellings"; and our understanding is that from July 2024 an exemption was added for
accommodation services up to ₹20,000 per person per month for a continuous stay of at least 90 days.
The CA should confirm the current text and tell us:

- whether NivasGo owners' typical stays (monthly rent, often with meals) fall inside the exemption;
- what happens for stays shorter than 90 days, rent above ₹20,000, or rooms let to non-students/workers;
- whether meals make it a composite or mixed supply with a different rate;
- the registration threshold that applies to an owner (turnover-based), so we know which owners will have
  a GSTIN at all.

The code takes no position: `tax_rate_bps = 0` for everyone.

### Q2 — Which SAC goes on a rent invoice? **needs Srini / CA decision**

The code hard-codes `996311` (accommodation services) as the column default. An alternative the CA may
prefer is a residential rental code (e.g. 9972xx). Changing it is a new migration (new default) or a
per-operator / per-property setting; past documents keep their snapshot.

### Q3 — What should the document be called, and who may issue what? **needs Srini / CA decision**

Every rent charge produces a "Rent invoice" today. If the supply is exempt, a registered owner would
normally issue a **bill of supply**, not a tax invoice; an unregistered owner issues neither as a GST
document. Decide the titles per case (registered / unregistered, taxable / exempt). Code change:
`app/pdf_text.py` labels and `document_pdf`, plus a flag per operator or property.

### Q4 — Numbering rules. **needs Srini / CA decision** (format is settled by PR #70)

- GST invoice serial numbers must be at most 16 characters and unique per financial year. This branch
  makes 18 characters; PR #70 fixes that.
- Series run per **operator**, but GST registration is per **state** (per GSTIN). An owner with properties
  in Telangana and Andhra Pradesh would need two GSTINs and two series; `operators` holds one `gstin`.
  Decide whether to model GSTIN per property/state. That is a schema change.
- Is a separate receipt series (`RCT/…`) acceptable alongside the invoice series? (The code assumes yes.)

### Q5 — Booking amounts, deposits and corrections. **needs Srini / CA decision**

- **Booking amount** is an advance. If the rent is taxable, does the owner need a receipt voucher on the
  payment date? Today the receipt is numbered at move-in.
- **Deposits** get a "Payment receipt". Deposit deductions (damage, notice) may be consideration for a
  supply; they get no document today.
- **Reversals and refunds** get no credit note. If the original was a tax invoice, a credit note may be
  required.

### Q6 — Owner GSTIN capture. **needs Srini decision** (product, not tax)

There is no way for an owner or our team to enter `legal_name` / `gstin`. Needed: an owner-console field
(owner only), admin verification, and an audit row. API change + `pnpm gen:api`.

### Q7 — If NivasGo charges a platform fee. **needs Srini / CA decision**

Turning the fee on is one admin call (`PUT /v1/admin/platform-fee`), and the transfer maths already handle
it. **Everything tax-related around it does not exist yet.** The CA must answer:

1. **Who is the recipient of NivasGo's service**: the owner (the fee is taken from the owner's transfer)
   or the tenant? This decides who gets NivasGo's tax invoice.
2. **NivasGo's own GST registration**: required from the first rupee as an e-commerce operator, or only
   above the threshold? In which state?
3. **SAC and rate** for the fee (a support / intermediary service code, typically 18%; CA to name the code).
4. **Fee inclusive or exclusive of GST**: is `fee_bps` the fee including GST, or is GST added on top
   (which reduces the owner's transfer further)?
5. **TCS under section 52 (CGST Act)** for e-commerce operators that collect consideration on behalf of
   suppliers: does it apply when the gateway's Route/split moves the money straight to the owner? If it
   does, NivasGo would withhold TCS from every transfer, file GSTR-8 and register compulsorily.
6. **Section 9(5)**: for some accommodation services supplied through an e-commerce operator, the operator
   (not the supplier) pays the GST. Does this apply to NivasGo for PG/hostel beds, with or without a fee,
   and does the exemption in Q1 make it moot? **This could apply even with the fee off**, so it should be
   asked first.
7. **Income-tax TDS under section 194-O** for e-commerce operators (not GST, but the same question of
   whether NivasGo "facilitates" the sale).
8. **Refunds:** NivasGo returns its fee on a full refund (see 1.5). Is a credit note for the fee required?
9. **Booking amount with a fee:** at move-in `credit_booking_amount` credits the **full** order amount to
   the resident's ledger, while the owner received `amount − fee`. Who bears the fee is a business
   decision **needs Srini decision**.

Code and configuration that would have to change if a fee is charged (none of it exists):

| Area                      | Change                                                                                                                                                                                                                                               |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Config                    | `platform_fee_settings` via `PUT /v1/admin/platform-fee`; NivasGo's legal name, GSTIN, state and address (env or a settings table; not a secret)                                                                                                     |
| Document series           | a NivasGo invoice series of its own (≤ 16 characters, per FY). `document_counters` and `ledger_documents` are keyed to `operator_id` and `kind IN ('invoice','receipt')`, so this needs a new migration (new kind or new tables), not an edit of 014 |
| Tax maths                 | GST on the fee in integer paise; CGST+SGST vs IGST by place of supply (NivasGo's state vs the recipient's)                                                                                                                                           |
| Transfer and refund maths | `create_order` (`transfer_paise`) and `_call_refund` if GST on the fee or TCS is withheld from the owner                                                                                                                                             |
| Documents                 | a NivasGo tax invoice PDF for the fee, delivered to the owner (owner console download, audit-logged); credit notes on refund                                                                                                                         |
| Reporting                 | data for NivasGo's GST returns (and GSTR-8 if TCS applies)                                                                                                                                                                                           |
| Process                   | a new ADR (money flow), and Srini's explicit OK before merge (CLAUDE.md: money changes need the user's OK)                                                                                                                                           |

---

## What is needed from Srini before any GST line appears

1. A CA answer to **Q1** and **Q7.6** (exemption, and whether section 9(5) puts any GST on NivasGo even
   with the fee off). These change money, not presentation.
2. A decision on **Q6** (owners entering their GSTIN) and **Q4** (one GSTIN per operator or per state).
3. Before any platform fee is switched on: the answers to **Q7.1–Q7.5** and NivasGo's own GST registration.

Until then the code issues owner rent invoices and receipts with tax 0 and the platform fee off, which is
the honest state: no GST line, and no wrong GST line either.
