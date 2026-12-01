# 0011 — Design tokens package shared by web, admin and mobile

**Status:** Accepted (2026-11-30)

## Context

`docs/design/README.md` defines mandatory tokens: teal-700 primary, the "available" green, warning
and danger colours, radii, a 14px body and a minimum of 11px. Web and admin use Tailwind; mobile
uses React Native styles. Copying hex values into each app would drift.

## Decision

- `packages/ui-tokens/src/tokens.json` is the single source.
- `scripts/generate.mjs` writes two committed files:
  - `src/generated/theme.css`: a Tailwind **v4** `@theme` block (Tailwind v4 is configured in CSS,
    so this replaces the v3-style JS preset). Web and admin `@import "@nivasgo/ui-tokens/theme.css"`
    and get classes like `bg-teal-700`, `text-available`, `rounded-control`, `text-body`.
  - `src/generated/tokens.ts`: a typed `tokens` object (numbers in px) for mobile and TS code.
- Fonts: Inter for everything, Noto Sans Telugu for Telugu (line-height 1.6); loaded with
  `next/font` on web and `@expo-google-fonts` on mobile.
- Tests check key values against the design README, the 11px minimum, and that the generated files
  match `tokens.json`; CI regenerates and fails on diff.

## Consequences

- Changing a token is one edit plus `pnpm --filter @nivasgo/ui-tokens generate`.
- Wording lives in `packages/i18n`, not here; tokens are visual only.
- One-off colours that appear in single screens of the design (hero tint, sidebar text) are used
  as arbitrary values for now; promote them to tokens when they repeat.
