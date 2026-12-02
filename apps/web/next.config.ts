import type { NextConfig } from "next";
import { securityHeaders as headersFor } from "@nivasgo/web-session/csp";

// HSTS, Permissions-Policy, frame and referrer rules; the per-request CSP (nonce) is set in src/proxy.ts.
const securityHeaders = headersFor("web");

const config: NextConfig = {
  // Workspace packages ship TypeScript source; Next compiles them.
  transpilePackages: [
    "@nivasgo/api-client",
    "@nivasgo/i18n",
    "@nivasgo/ui-tokens",
    "@nivasgo/web-session",
  ],
  poweredByHeader: false,
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // Pages opened from emailed one-time links: the token must never leak in a Referer header.
      // (Later rules win for the same header.)
      {
        source: "/(reset-password|verify-email)",
        headers: [{ key: "Referrer-Policy", value: "no-referrer" }],
      },
    ];
  },
};

export default config;
