# Screenshots

None are kept in the repository. Every screenshot is a capture of real running code, named for where it was
taken (docs/PLAYBOOK.md H1):

- **`ci-*`**: taken by CI on every run.
  - Playwright specs: `packages/e2e/tests/helpers.ts`, `screenshot(...)`. They're in the **`ci-screenshots`**
    artifact of the "E2E smoke" job, in folders by area (`accounts/`, `phase-3/` search and listings, `phase-4/`
    bookings and visits, `phase-5/` owner console, `phase-6/` payments, `phase-7/` reviews, `phase-8/` admin
    console, `phase-9/` authority portal). Kept 90 days.
  - The app on an Android emulator: the `ci-maestro-*` artifact of "Mobile on a device".
- **`local-fresh-*`**: the same specs run locally on a freshly reset stack (`pnpm e2e:spec <spec>`), in
  `packages/e2e/screenshots/` (git-ignored).
- **`qa-*`**: taken on the QA environment.

To show a screen in a PR, link the CI run's `ci-screenshots` artifact, or attach a `ci-` / `local-fresh-` file
from it under that name. Never a mock-up, an edited image or a render. If a screen can't be captured, write
"no screenshot" and why.

The unlabelled captures that used to be here (phases 3–9 and accounts, taken before the naming rule) were
deleted on 2026-12-04. CI retakes all of them on every run.
