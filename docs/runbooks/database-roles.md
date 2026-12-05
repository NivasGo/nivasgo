# Database roles

Decision: docs/adr/0025. Migration `021_db_roles.sql` creates the group roles; `apps/api/db/grants.sql`
holds the grants and is re-applied after every `python -m app.migrate`.

## Login users per environment

`scripts/db_login_roles.py` creates (or updates) `nivasgo_api_login` and `nivasgo_worker_login` as the schema
owner, makes them members of `nivasgo_api` / `nivasgo_worker`, and sets `nivasgo.environment`. It reads the
passwords from the login URLs (`API_DATABASE_URL`, `WORKER_DATABASE_URL`) and sends Postgres only a
**SCRAM-SHA-256 verifier**, never the text.

- **Why:** RDS logs every DDL statement (`log_statement = ddl`), so a typed
  `CREATE ROLE ... PASSWORD '<text>'` would put the password in CloudWatch. Never type one by hand.
- **AWS:** after the migrations, run the migrate task again with the command
  `python -m scripts.db_login_roles` (`launch-plan.md`, rebuild script step 6). That task gets
  `API_DATABASE_URL` / `WORKER_DATABASE_URL` from the `DATABASE_URL` keys of the api and worker secrets
  (`nivasgo/<env>/api`, `nivasgo/<env>/worker`).
- **Staging box:** the `db-roles` step of `infra/docker-compose.staging-box.yml` runs it after every migration.

Generate each password as random hex (`openssl rand -hex 24`) and store only the full `postgresql://` URL in
Secrets Manager, never in the repo. `nivasgo_report_login` (`REPORTING_DATABASE_URL` in the worker secret) is
created the same way when reporting is set up; it is not automated yet.

| Process                          | Variable                 | User                   |
| -------------------------------- | ------------------------ | ---------------------- |
| `python -m app.migrate` (deploy) | `MIGRATION_DATABASE_URL` | the schema owner       |
| API                              | `DATABASE_URL`           | `nivasgo_api_login`    |
| worker and scheduled jobs        | `DATABASE_URL`           | `nivasgo_worker_login` |
| reporting tools                  | their own setting        | `nivasgo_report_login` |

The API, worker and jobs refuse to start in staging or production if their user is a superuser, owns the
schema, or is not a member of its role.

## Checks

```sql
-- Who is in which role
SELECT r.rolname, m.rolname AS member_of FROM pg_auth_members a
JOIN pg_roles r ON r.oid = a.member JOIN pg_roles m ON m.oid = a.roleid
WHERE m.rolname LIKE 'nivasgo_%';

-- What the API may do on one table (expect SELECT and INSERT only)
SELECT privilege_type FROM information_schema.role_table_grants
WHERE grantee = 'nivasgo_api' AND table_name = 'ledger_entries';
```

## Giving reporting a new table

Check that the table holds no personal data: no people, contacts, sessions, messages, payments or audit
records. Then add it to the reporting list in `db/grants.sql` in a PR; it applies at the next migration
run.

## Rotating a database password

1. Put a new random password in the login URL (`DATABASE_URL` of the api or worker secret) as a new version.
2. Run the migrate task with `python -m scripts.db_login_roles` (it sets both login users from the secrets).
3. Force a new ECS deployment of the service (tasks read secrets when they start). Between steps 2 and 3,
   running tasks keep their open connections; new connections fail until the deployment finishes.
