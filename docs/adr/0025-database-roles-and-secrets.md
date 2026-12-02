# 0025 — Least-privilege database roles, production secrets and log scrubbing

- Status: Proposed (needs review)
- Date: 2026-12-02
- Phase: 11 (launch hardening), part 1

## Context

Until now the API, worker and migrations used one database user, the schema owner. A bug or an injected
query in the API could then ALTER or DROP tables, TRUNCATE them, or disable the triggers that keep the
ledger, audit log and authority records append-only. Production secrets had no rule for where they live,
and the log scrubber did not cover phone numbers, emails or Aadhaar-like numbers.

## Decision

**Database roles** (migration `021_db_roles.sql`; grants in `apps/api/db/grants.sql`):

- **Schema owner**: used by `app.migrate` only, through `MIGRATION_DATABASE_URL`. May do everything.
- **`nivasgo_api`** (the API): SELECT, INSERT, UPDATE and DELETE on rows.
  - No DDL, no TRUNCATE, no trigger changes, no writes to `schema_migrations`.
  - Only SELECT and INSERT on the append-only tables: ledger entries and documents, audit log, request
    and payment events, authority approvals, disclosures and exports, transparency reports.
- **`nivasgo_worker`** (worker and scheduled jobs): the same rights as the API, as a separate role so each
  can be traced and limited on its own.
- **`nivasgo_reporting`** (internal reporting): SELECT only, on an allow-list of non-personal tables and
  views (cities, localities, rooms, beds, vacancy, review stats, reply times, compliance status,
  integration events, transparency reports and similar). No people, contacts, sessions, messages,
  payments or audit records.

How it works:

- The roles are group roles (NOLOGIN). Each environment creates its own login users and makes them
  members (`docs/runbooks/database-roles.md`; a manual step after the first apply, so no password is in
  Terraform state).
- `db/grants.sql` is re-applied after every migration run, so a table added later gets the same rules
  without a manual grant. A new table stays invisible to reporting until it is added to the list.
- The append-only triggers stay. The grants are a second, independent lock.
- In staging and production the API, worker and jobs refuse to start if their user is a superuser, owns
  the schema, or is not a member of its role.
- The test suite runs the API as a login that is only a member of `nivasgo_api`, so every API test also
  proves the app works with least privilege.

**Production secrets.**

- All of them come from AWS Secrets Manager (keys, passwords, tokens) or SSM Parameter Store (non-secret
  settings). ECS injects them as environment variables when a task starts.
- There is no `.env` file in production; the API refuses to start if it finds one.
- Secrets never go in the database, the repo, Terraform outputs or plain task-definition values.
- JWT signing keys rotate by `kid`, with two keys valid during the overlap
  (`docs/runbooks/secrets-and-keys.md`, tested).

**Logs.**

- The scrubber now also removes Indian mobile numbers, emails, Aadhaar-like 12-digit numbers and Expo
  push tokens, on top of tokens, codes, passwords and hashes.
- It runs on every handler, so records from child loggers are covered, and on exception tracebacks.
- A test runs a real sign-up and booking flow and checks that the raw log records, before scrubbing,
  hold no personal data.
- App logs are kept 30 days (CloudWatch retention, set in Terraform). The audit log is kept as ADR 0021
  says.

## Consequences

- Locally, the dev stack still uses one superuser; nothing changes for `pnpm dev`.
- An operation the API role may not do now fails loudly (InsufficientPrivilege) instead of succeeding.
- A schema change needs the migration user, which only the deploy pipeline holds.
- The reporting allow-list must be reviewed whenever a table is added to it.
