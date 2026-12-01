# 0009 — Monorepo layout: pnpm + Turborepo for TypeScript, uv for Python

**Status:** Accepted (2026-11-30)

## Context

NivasGo has one API (Python) and three clients (public web + owner console, admin console, mobile)
that share wording, design tokens and API types. Keeping them in separate repositories would let
those drift: a renamed API field, a changed colour or a corrected Telugu string would need
coordinated releases across repositories.

## Decision

One repository:

```
apps/api      apps/web      apps/admin      apps/mobile
packages/api-client   packages/ui-tokens   packages/i18n   packages/config
infra/   docs/adr/   docs/runbooks/   docs/design/
```

- **pnpm workspaces** (isolated `node_modules`, strict) and **Turborepo** for task orchestration
  and caching (`build`, `lint`, `typecheck`, `test`, `dev`).
- **uv** with `pyproject.toml` + `uv.lock` for the API. Python runs inside Docker locally, so
  developers only need Node, pnpm and Docker Desktop on Windows. `apps/api/package.json` wraps the
  Docker commands so `pnpm test` / `pnpm lint` cover the API too.
- Workspace packages ship TypeScript source (no build step). Next.js compiles them via
  `transpilePackages`; Metro compiles them for Expo.
- Root scripts: `dev`, `build`, `test`, `lint`, `typecheck`, `gen:api`.
- Versions are pinned exactly for tools (pnpm via `packageManager`, uv in CI and the Dockerfile).
  Expo-managed packages use the ranges Expo's SDK declares.

## Consequences

- One PR can change the API, regenerate the client and update every app; CI checks them together.
- Different React Native and web toolchains coexist; React is aligned to the version Expo's SDK pins.
- Version choices made at setup: TypeScript 6.0 (typescript-eslint does not yet support 7.0),
  ESLint 9 (eslint-config-next's plugins do not yet support ESLint 10). Revisit when they do.
