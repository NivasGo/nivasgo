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
  // `next dev` only: the e2e tests open admin on 127.0.0.1 (web stays on localhost) so the two
  // apps get separate cookie jars, as their separate domains do in production.
  allowedDevOrigins: ["127.0.0.1"],
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default config;
