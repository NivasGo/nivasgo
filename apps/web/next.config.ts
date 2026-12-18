import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";
import { securityHeaders as headersFor } from "@nivasgo/web-session/csp";

// HSTS, Permissions-Policy, frame and referrer rules; the per-request CSP (nonce) is set in src/proxy.ts.
const securityHeaders = headersFor("web");

const config: NextConfig = {
  // Workspace packages ship TypeScript source; Next compiles them.
  transpilePackages: [
    "@nivasgo/api-client",
    "@nivasgo/i18n",
    "@nivasgo/photo-edit",
    "@nivasgo/ui-tokens",
    "@nivasgo/web-session",
  ],
  poweredByHeader: false,
  // Docker image (apps/web/Dockerfile): a self-contained server in .next/standalone. This is a pnpm
  // workspace, so tracing starts at the repo root to pick up the workspace packages.
  output: "standalone",
  outputFileTracingRoot: fileURLToPath(new URL("../..", import.meta.url)),
  // Help articles are read from disk at request time (src/lib/help.ts): ship them with the server.
  outputFileTracingIncludes: { "/help/**": ["./src/content/help/**/*"] },
  experimental: {
    // Keep Next's caches (rendered pages, fetch and image caches) in memory, never written under .next:
    // the containers run with a read-only root filesystem (infra/terraform/modules/app/ecs.tf).
    isrFlushToDisk: false,
  },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // Pages opened from emailed one-time links: the token must never leak in a Referer header.
      // (Later rules win for the same header.)
      {
        source:
          "/(reset-password|verify-email|guest/confirm|owner/payments/confirm-change|owner/login)",
        headers: [{ key: "Referrer-Policy", value: "no-referrer" }],
      },
      // Pay links carry their token in the path (/pay/<token>, /pay/<token>/upi).
      { source: "/pay/:path*", headers: [{ key: "Referrer-Policy", value: "no-referrer" }] },
      // Invite links too (/i/<token>; docs/adr/0036 §7).
      { source: "/i/:path*", headers: [{ key: "Referrer-Policy", value: "no-referrer" }] },
      // The public brand files (the email header logo) are meant to be shown in email clients on other
      // origins. Only /brand/*; everything else stays same-origin.
      {
        source: "/brand/:path*",
        headers: [{ key: "Cross-Origin-Resource-Policy", value: "cross-origin" }],
      },
    ];
  },
};

export default config;
