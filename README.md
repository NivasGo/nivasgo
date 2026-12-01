# NivasGo

PGs and hostels in Telangana and Andhra Pradesh: tenants find beds that are actually available and
verified safe; owners run beds, residents, rent, deposits and compliance.

| Path          | What                                                                                         |
| ------------- | -------------------------------------------------------------------------------------------- |
| `apps/api`    | FastAPI + Postgres 16/PostGIS: the only backend ([README](apps/api/README.md))               |
| `apps/web`    | Next.js public site + `/owner` console                                                       |
| `apps/admin`  | Next.js admin console                                                                        |
| `apps/mobile` | Expo app (tenant + owner modes)                                                              |
| `packages/*`  | generated API client, design tokens, i18n (en + te), shared config                           |
| `infra/`      | docker-compose for local development                                                         |
| `docs/`       | [design spec](docs/design/README.md), [ADRs](docs/adr/README.md), [runbooks](docs/runbooks/) |

## Quick start (Windows, PowerShell)

Needs Docker Desktop (WSL2 engine), Node 24 and pnpm 12. Details: [local dev runbook](docs/runbooks/local-dev-windows.md).

```powershell
pnpm install
pnpm dev          # web http://localhost:3100 · admin http://localhost:3101 · API http://localhost:8000/docs
pnpm test
```

Working on the code? Read [CLAUDE.md](CLAUDE.md) first: it has the non-negotiable rules and the
wording table.
