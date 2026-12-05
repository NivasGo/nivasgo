# Database roles

Decision: docs/adr/0025. Migration `021_db_roles.sql` creates the group roles; `apps/api/db/grants.sql`
holds the grants and is re-applied after every `python -m app.migrate`.

## Login users per environment

Run once per environment as the schema owner, after the first `tofu apply` (a manual step: Terraform does
not create them, since that would need network access to the private database and would put the passwords
in its state). Generate each password, store it in AWS Secrets Manager as a full `postgresql://` URL (JSON key `DATABASE_URL`
of `nivasgo/<env>/api` and `nivasgo/<env>/worker`; `REPORTING_DATABASE_URL` in `nivasgo/<env>/worker`), and
never in the repo.

```sql
CREATE ROLE nivasgo_api_login    LOGIN PASSWORD '<from Secrets Manager>' IN ROLE nivasgo_api;
CREATE ROLE nivasgo_worker_login LOGIN PASSWORD '<from Secrets Manager>' IN ROLE nivasgo_worker;
CREATE ROLE nivasgo_report_login LOGIN PASSWORD '<from Secrets Manager>' IN ROLE nivasgo_reporting;
```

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

1. Put a new password in Secrets Manager as a new version.
2. As the owner: `ALTER ROLE nivasgo_api_login PASSWORD '<new>'`.
3. Make the new version current and force a new ECS deployment (tasks read secrets when they start).
