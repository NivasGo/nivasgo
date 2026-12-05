# Database roles

Decision: docs/adr/0025. Migration `021_db_roles.sql` creates the group roles; `apps/api/db/grants.sql`
holds the grants and is re-applied after every `python -m app.migrate`.

## The schema owner: `nivasgo_migrator`

Staging and production databases belong to a dedicated migration login, `nivasgo_migrator` (`LOGIN
CREATEROLE`, never superuser). Migrations, `db_login_roles.py` and the staging seed connect as it, through
`MIGRATION_DATABASE_URL`. It has its own random password in Secrets Manager (the api secret's
`MIGRATION_DATABASE_URL` key; `MIGRATOR_DB_PASSWORD` on the staging box).

The RDS master user (`nivasgo_owner`) is used **once per new database**, by
`python -m scripts.db_login_roles --setup` (the ECS **db-setup** task; `db-setup` in the box compose). As the
master, it sets `nivasgo.environment`, creates the extensions, creates `nivasgo_migrator` and makes it the
owner of the database. It refuses a database whose tables already belong to someone else. After that, nothing
of ours reads the master password: RDS manages and rotates it on its own (`manage_master_user_password`), and
deploys keep working (`tests/test_db_login_roles.py` changes the master password between two deploys; so does
the "Staging box stack" CI job).

Only the db-setup task's own execution role may read the master secret; the services' execution role cannot.

## Login users per environment

`scripts/db_login_roles.py` (no flag) connects as `nivasgo_migrator` and creates (or updates)
`nivasgo_api_login` and `nivasgo_worker_login` as members of `nivasgo_api` / `nivasgo_worker`. It reads the
passwords from the login URLs (`API_DATABASE_URL`, `WORKER_DATABASE_URL`) and sends Postgres only a
**SCRAM-SHA-256 verifier**, never the text (the setup does the same for the migrator).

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
| `python -m app.migrate` (deploy) | `MIGRATION_DATABASE_URL` | `nivasgo_migrator`     |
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

The RDS master password needs nothing from us. For `nivasgo_migrator`: put a new password in
`MIGRATION_DATABASE_URL`, then run the db-setup task once more (it only updates the password and checks
ownership). For the login users:

1. Put a new random password in the login URL (`DATABASE_URL` of the api or worker secret) as a new version.
2. Run the migrate task with `python -m scripts.db_login_roles` (it sets both login users from the secrets).
3. Force a new ECS deployment of the service (tasks read secrets when they start). Between steps 2 and 3,
   running tasks keep their open connections; new connections fail until the deployment finishes.
