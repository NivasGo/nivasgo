# Fidelity pass: the brand upgrade (Dec 2026)

What was checked against the brand spec (sections 1–11), what was fixed on the way, and what is
left open. Evidence: the `local-fresh-*` screenshots in each PR (the `pr-shots` branch), taken with
`pnpm --filter @nivasgo/e2e shots` against `pnpm local:up` at 1440 px and 390 px. The app screenshots
come from the Android emulator (Expo Go).

## How it was checked

For every web screen in the screenshot set (home, search, a filtered search, the type pages, a listing,
log in, sign up, owner sign-up, help, the owner dashboard, beds, residents and payments, and the admin
dashboard, verification and listings), at 1440 and 390, plus the app home, listing and Telugu screens,
and all 72 email templates (36 events, en + te), I looked at the following.

- **Grid and container:** 8 px rhythm, 1280 px page container with 56/20 px gutters, 1200 px console content.
- **Type on the scale:**
  - display, h1–h3, lead, body, small and label only;
  - nothing below 13 px, and Telugu body at 16 px;
  - CI fails on any font size, family or colour outside the tokens (`scripts/ci/check-design-tokens.mjs`).
- **Colour:** ink, coral only for fills and labels, green only for availability, amber and danger for
  status. Contrast pairs are tested in `packages/ui-tokens`.
- **Words:** the glossary in `docs/design/README.md`. The i18n tests fail on "PG" as the umbrella word and
  on hotel words.
- **Home:** no empty states; sections without listings are left out.
- **Photos match their text:** type tiles and cards (bunks for hostels, desks for student housing,
  private rooms for co-living).

## Fixed during the pass

- **Search:** typed text found fewer places than choosing the place (Madhapur 2 vs 6). Typed text that
  names a place now searches like choosing it, with aliases and typos handled.
- **Home:** the "Popular localities" grid showed "No places yet" tiles. It is gone; sections without
  listings are hidden.
- **Hero wording:** the hero lead's "Visit first" is a banned word. It now reads "Visit before you book".
- **Coral on ink:** coral label text on the ink band was 4.4:1. A new `accent-on-ink` token gives 5.4:1.
- **Amber pills:** amber pill text was 3.9:1. Pills use `warn-text` for text and amber for the dot.
- **Heading levels:** card titles under the page `h1` on search were `h3`. They are now `h2` (`h3` on home,
  under section headings).
- **Sort:** the search sort lost "Top rated" when reduced to relevance, price and newest. It is kept as
  a fourth option, since reviews depend on it.
- **Emails:**
  - Emails were plain text. They now use one HTML layout: lockup, 16 px, ink buttons and a legal footer.
  - The header logo was blocked by `Cross-Origin-Resource-Policy: same-origin`; `/brand/*` is now
    cross-origin.
  - The local stack's API had no `WEB_BASE_URL`, so email links pointed at port 3100.
- **Admin:** page titles were at h3 size. They now use `type-h2` like the owner console.
- **App:** the hero overlay was darker than the web's and was lightened. Telugu `label` text (13 px)
  is raised to 14 px, and line heights round up so vowel signs never clip.

## Open (not fixed tonight)

- **Login and sign-up (#41):** the redesign waits for review. Until it merges, the 390 px screens show the
  previous form.
- **Authenticator banner (#37):** "Authenticator off (QA)" waits for review.
- **Owner console on phones:** the sidebar sits on top (switcher, a horizontal nav row, language,
  Log out) before the content. It works, but a compact top bar with a menu sheet, like the public header,
  would be better.
- **Legal texts** still say "PG" (they change with a new terms version), and the **consent notice**
  wording waits for an OK (see `docs/INDIA_DLT_TEMPLATE_INVENTORY.md`).
- **Telugu:** Telugu strings are drafts until a native speaker reviews `packages/i18n/REVIEW-te.md`.
  Hindi is partial (header, footer, auth, home); the rest falls back to English.
- **iOS:** not checked (no simulator on this laptop).
- **App font scaling:** capped at 1.3× and unit-tested at 360dp and 430dp; not yet checked on an emulator
  at the largest system font setting.

## Closed 2026-12-04

- **Search filters:** the Rent per bed placeholders are "Min ₹" / "Max ₹" (te: "కనిష్ట ₹" / "గరిష్ట ₹"),
  so they fit the 15.5rem sidebar; the inputs keep "Minimum rent (₹)" / "Maximum rent (₹)" as their
  accessible names.
- **Admin listings on phones:** the reason input takes at least 16rem and the Suspend button wraps below
  it on a phone instead of squeezing the placeholder (every reason form in the admin console).
- **Search grid:** the listing gallery already picks 1 + 4, 1 + 2 or 1 + 1 tall tiles by photo count, so
  no cell is left empty.
- **App owner mode:** the Maestro owner flow (`apps/mobile/.maestro/owner.yaml`) logs in on the emulator
  and captures owner screens in CI (`ci-maestro-*` artifact of "Mobile on a device").
