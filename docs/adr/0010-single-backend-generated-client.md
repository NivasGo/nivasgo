# 0010 — Single backend; TypeScript client generated from OpenAPI

**Status:** Accepted (2026-11-30)

## Context

Three clients talk to the API. Hand-written TypeScript types drift from the server silently, and a
second backend (for example Next.js API routes or a BFF) would duplicate business rules that
ADR 0001 deliberately keeps in Postgres and one FastAPI service.

## Decision

- `apps/api` is **the only backend**. Next.js apps do not implement business logic in route handlers;
  they render and call the API.
- The API's OpenAPI spec is exported without a server (`scripts/export_openapi.py`) to
  `apps/api/openapi.json`, which is committed.
- `packages/api-client` is generated from that file with `@hey-api/openapi-ts` (fetch client, types,
  SDK functions) into `src/gen`, also committed. `pnpm gen:api` does both steps.
- OpenAPI `operationId` = the Python handler's function name, so the client reads naturally
  (`moveIn`, `pendingRent`, `searchListings`); a test enforces unique, readable ids.
- CI regenerates both and fails on any diff. Another API test fails if the spec contains words the
  wording table bans (`check_in`, `free_beds`, `dues`, …).
- All routes live under `/v1`, except provider webhooks whose URLs are registered externally.

## Consequences

- API changes reach the clients only through regeneration, so type errors show up at compile time.
- Endpoints without a `response_model` produce untyped (`unknown`) responses in the client. v0.1
  endpoints mostly lack them; add response models as each endpoint gets a real client.
- Committed generated code makes diffs larger, in exchange for reviewable, reproducible output.
