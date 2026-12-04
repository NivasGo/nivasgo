# Approved designs

Design freeze (CLAUDE.md, "Working rules"): a new or reworked screen is built only after Srini approves
its design. Add one row per screen before the PR that builds it starts. Fixes, copy changes and bugs on an
approved screen need no new row.

**Baseline:** every screen in `docs/design/screens/` (the design handoff), and every screen shipped
before 2026-12-03, counts as approved as it stands. Reworking one of them needs a new row.

| Screen | Surface (web / owner / admin / app) | Design (canvas link or screenshot path) | Approved by | Date |
| ------ | ----------------------------------- | --------------------------------------- | ----------- | ---- |

## Needs design

Screens and documents that are wanted but must not be built until a design is approved and moved into the
table above.

| Screen or document | Surface | Why it is wanted | Asked by | Date |
| ------------------ | ------- | ---------------- | -------- | ---- |
| Monthly statement PDF (per resident and per property) | owner, app | One printable month that equals the ledger: rent, payments, refunds, deposit deductions, pending rent (`docs/design/MONEY-WORDS.md`). Its totals must be covered by `apps/api/tests/test_money_adds_up.py`. | Srini | 2026-12-04 |
