# syntax=docker/dockerfile:1
# NivasGo public web app + owner console (Next.js standalone server on port 3100).
# Build from the repo root:  docker build -f apps/web/Dockerfile -t nivasgo-web:<git sha> .
# The image is environment-agnostic: every setting (SITE_URL, API_URL, MAPS_PROVIDER...) is read at
# runtime, so the same image is promoted from staging to production. No build args, no secrets.
# deploy/.env.example lists the runtime variables.

# Node 24.22.3 (released 2026-11-10). Dependabot proposes updates (.github/dependabot.yml).
FROM node:24.22.3-bookworm-slim AS build
ENV CI=true NEXT_TELEMETRY_DISABLED=1
RUN npm install --global --no-fund --no-audit pnpm@12.25.1
WORKDIR /repo

# Manifests first, so the dependency layer is reused until one of them changes.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json apps/web/
COPY packages/api-client/package.json packages/api-client/
COPY packages/config/package.json packages/config/
COPY packages/i18n/package.json packages/i18n/
COPY packages/photo-edit/package.json packages/photo-edit/
COPY packages/ui-tokens/package.json packages/ui-tokens/
COPY packages/web-session/package.json packages/web-session/
RUN --mount=type=cache,id=nivasgo-pnpm-store,target=/pnpm-store \
    pnpm install --frozen-lockfile --store-dir /pnpm-store --filter "@nivasgo/web..."

COPY packages/api-client packages/api-client
COPY packages/config packages/config
COPY packages/i18n packages/i18n
COPY packages/photo-edit packages/photo-edit
COPY packages/ui-tokens packages/ui-tokens
COPY packages/web-session packages/web-session
COPY apps/web apps/web
# Next's standalone server serves public/ and .next/static only from inside its own tree.
RUN pnpm --filter @nivasgo/web build \
 && mkdir -p apps/web/public \
 && cp -r apps/web/public apps/web/.next/standalone/apps/web/public \
 && cp -r apps/web/.next/static apps/web/.next/standalone/apps/web/.next/static

FROM node:24.22.3-bookworm-slim AS runtime
ENV NODE_ENV=production \
    HOSTNAME=0.0.0.0 \
    PORT=3100 \
    NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
# Owned by root and not writable by the app user. Next keeps its caches in memory
# (experimental.isrFlushToDisk = false), so the container runs with a read-only root filesystem;
# only /tmp needs to be writable.
COPY --from=build /repo/apps/web/.next/standalone ./
# uid/gid 1000 ("node" in the base image). Builds for linux/amd64 and linux/arm64 (the AWS boxes are arm64).
USER node:node
EXPOSE 3100
CMD ["node", "apps/web/server.js"]
