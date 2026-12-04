# syntax=docker/dockerfile:1
# NivasGo admin console (Next.js standalone server on port 3101).
# Build from the repo root:  docker build -f apps/admin/Dockerfile -t nivasgo-admin:<git sha> .
# The image is environment-agnostic: every setting (SITE_URL, API_URL, WEB_BASE_URL...) is read at
# runtime, so the same image is promoted from staging to production. No build args, no secrets.
# docs/runbooks/deploy-and-smoke.md lists the runtime variables.

# Node 24.22.3 (released 2026-11-10). Dependabot proposes updates (.github/dependabot.yml).
FROM node:26.13.1-bookworm-slim AS build
ENV CI=true NEXT_TELEMETRY_DISABLED=1
RUN npm install --global --no-fund --no-audit pnpm@12.25.1
WORKDIR /repo

# Manifests first, so the dependency layer is reused until one of them changes.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/admin/package.json apps/admin/
COPY packages/api-client/package.json packages/api-client/
COPY packages/config/package.json packages/config/
COPY packages/i18n/package.json packages/i18n/
COPY packages/ui-tokens/package.json packages/ui-tokens/
COPY packages/web-session/package.json packages/web-session/
RUN --mount=type=cache,id=nivasgo-pnpm-store,target=/pnpm-store \
    pnpm install --frozen-lockfile --store-dir /pnpm-store --filter "@nivasgo/admin..."

COPY packages/api-client packages/api-client
COPY packages/config packages/config
COPY packages/i18n packages/i18n
COPY packages/ui-tokens packages/ui-tokens
COPY packages/web-session packages/web-session
COPY apps/admin apps/admin
# Next's standalone server serves public/ and .next/static only from inside its own tree.
RUN pnpm --filter @nivasgo/admin build \
 && mkdir -p apps/admin/public \
 && cp -r apps/admin/public apps/admin/.next/standalone/apps/admin/public \
 && cp -r apps/admin/.next/static apps/admin/.next/standalone/apps/admin/.next/static

FROM node:26.13.1-bookworm-slim AS runtime
ENV NODE_ENV=production \
    HOSTNAME=0.0.0.0 \
    PORT=3101 \
    NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
# Owned by root and not writable by the app user. Next keeps its caches in memory
# (experimental.isrFlushToDisk = false), so the container runs with a read-only root filesystem;
# only /tmp needs to be writable.
COPY --from=build /repo/apps/admin/.next/standalone ./
# uid/gid 1000 ("node" in the base image); ECS sets the same user (infra/terraform/modules/app/ecs.tf).
USER node:node
EXPOSE 3101
CMD ["node", "apps/admin/server.js"]
