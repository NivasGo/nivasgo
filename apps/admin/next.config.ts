import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";
import { securityHeaders as headersFor } from "@nivasgo/web-session/csp";

// HSTS, Permissions-Policy, never framed or indexed; the per-request CSP (nonce) is set in src/proxy.ts.
const securityHeaders = headersFor("admin");

const config: NextConfig = {
  // Workspace packages ship TypeScript source; Next compiles them.
  transpilePackages: [
    "@nivasgo/api-client",
    "@nivasgo/i18n",
    "@nivasgo/ui-tokens",
    "@nivasgo/web-session",
  ],
  poweredByHeader: false,
  // Docker image (apps/admin/Dockerfile): a self-contained server in .next/standalone. This is a pnpm
  // workspace, so tracing starts at the repo root to pick up the workspace packages.
  output: "standalone",
  outputFileTracingRoot: fileURLToPath(new URL("../..", import.meta.url)),
  experimental: {
    // Keep Next's caches (rendered pages, fetch and image caches) in memory, never written under .next:
    // the containers run with a read-only root filesystem (infra/terraform/modules/app/ecs.tf).
    isrFlushToDisk: false,
  },
  // `next dev` only: the e2e tests open admin on 127.0.0.1 (web stays on localhost) so the two
  // apps get separate cookie jars, as their separate domains do in production.
  allowedDevOrigins: ["127.0.0.1"],
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default config;
