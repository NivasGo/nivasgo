# Changing the API, migrations and generated code

## Add or change an endpoint

1. Edit the router in `apps/api/app/routers/`. Name the handler for what it does: the function name
   becomes the OpenAPI `operationId` and the generated client function (`move_in` → `moveIn`).
2. Give it a Pydantic request model and a `response_model` so the client is typed.
3. Scope operator data with `load_property` / `load_stay` (`app/auth.py`); write `audit()` rows for
   any read/export of resident data. Add a test where another operator gets 404.
4. `pnpm --filter @nivasgo/api test`
5. `pnpm gen:api` — writes `apps/api/openapi.json` and regenerates `packages/api-client/src/gen`.
6. `pnpm typecheck` — fix the apps against the new types. Commit everything together.

CI's **generated** job reruns step 5 and fails if anything changes.

## Add a migration

- New file `apps/api/db/migrations/NNN_short_name.sql` (next number). Never edit a merged migration.
- Rules belong in the schema (constraints, triggers, views); see ADR 0001.
- For data migrations, add a test using `migrate(dsn, until="NNN")` to load data under the previous
  schema, then migrate and assert (example: `tests/test_postgis.py`).
- Migrations run automatically when the API container starts.

## Demo data

`pnpm --filter @nivasgo/api seed:reset` wipes app tables and creates 3 operators, 12 properties
(Gachibowli, Madhapur, Kondapur, Ameerpet, Kukatpally, Benz Circle), rooms, beds, fake residents and
stays. One Vijayawada property is deliberately stale (hidden from search). Photos from
`docs/design/photos` go through the real pipeline (presigned upload → EXIF/GPS strip → resize) and
are marked `is_demo = true`. The seed refuses to run with `APP_ENV=production`, and a database
trigger rejects demo photos when `nivasgo.environment = 'production'`.

## Tokens and Telugu strings

- Tokens: edit `packages/ui-tokens/src/tokens.json`, run `pnpm --filter @nivasgo/ui-tokens generate`.
- Strings: add the key to `packages/i18n/src/en.ts` and `te.ts` (TypeScript forces both), then
  `pnpm --filter @nivasgo/i18n review-file` to refresh `REVIEW-te.md`. When a native speaker has
  approved a Telugu string, add its key to `reviewedTe` and regenerate.
