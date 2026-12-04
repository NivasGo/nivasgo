# Security headers (web and admin)

Source: `packages/web-session/src/csp.ts`. The per-request Content-Security-Policy is set by each app's
session proxy (`apps/*/src/proxy.ts`); the static headers come from `next.config.ts`. The API sends JSON
only and is behind the same Cloudflare zone (WAF and rate limits in `infra/terraform`).

| Header                       | Web                                                                      | Admin                                     |
| ---------------------------- | ------------------------------------------------------------------------ | ----------------------------------------- |
| Content-Security-Policy      | strict, nonce per request (below)                                        | stricter: no gateways, no maps, no frames |
| Strict-Transport-Security    | `max-age=63072000; includeSubDomains; preload`                           | same                                      |
| X-Frame-Options              | `DENY` (and CSP `frame-ancestors 'none'`)                                | same                                      |
| X-Content-Type-Options       | `nosniff`                                                                | same                                      |
| Referrer-Policy              | `strict-origin-when-cross-origin`; `no-referrer` on reset/verify pages   | `no-referrer`                             |
| Permissions-Policy           | no camera, microphone, payment, USB…; `geolocation=(self)` for "near me" | `geolocation=()` too                      |
| Cross-Origin-Opener-Policy   | `same-origin-allow-popups` (gateway popup)                               | `same-origin`                             |
| Cross-Origin-Resource-Policy | `same-origin` (web `/brand/*`: `cross-origin`, the email logo)           | same                                      |
| X-Robots-Tag                 | `noindex, nofollow` on private pages (below); public pages indexed       | `noindex, nofollow`                       |
| X-Powered-By                 | removed                                                                  | removed                                   |

## Private pages are never indexed

`packages/web-session/src/csp.ts` (`WEB_NOINDEX_PREFIXES`, `isNoindexPath`) lists the web pages that must not
be indexed: `/owner/*`, `/account/*`, sign-in, sign-up, password and email links, pay links (`/pay/*`,
`/payment/*`), bookings and visits, the shortlist, review forms and the request form under a listing. Each
gets three things:

- `X-Robots-Tag: noindex, nofollow` from the session proxy, on redirects too (an unsigned visit to
  `/owner` redirects to sign-in);
- a robots meta tag (`robots: { index: false, follow: false }` in the page's metadata);
- a Disallow line in production's robots.txt (`apps/web/src/app/robots.ts`). Outside production the whole
  site is disallowed.

Admin, including every authority page, sends the header on every response and disallows everything in
robots.txt. Test: `packages/e2e/tests/security-headers.spec.ts`. A page already indexed is dropped only once
a crawler sees the header, which robots.txt then blocks; ask for removal in Search Console if that happens.

## Content-Security-Policy

- `script-src 'self' 'nonce-…' 'strict-dynamic'`. Only scripts carrying the per-request nonce run, plus
  the scripts they load: the gateway and map SDKs are loaded by our own nonce'd code. No host allow-list,
  no `'unsafe-inline'`. `'unsafe-eval'` is added in `next dev` only.
- `style-src 'self' 'unsafe-inline'`: Next.js, next/font and the map SDKs inject styles. Scripts remain
  nonce-only, which is what blocks script injection.
- `connect-src` / `img-src`: `'self'`, the storage origin (`S3_PUBLIC_ENDPOINT_URL`, presigned uploads and
  downloads), the media origin (`MEDIA_PUBLIC_BASE_URL`), and the chosen maps provider
  (`MAPS_PROVIDER`). Web also lists the gateway (Razorpay, Cashfree) for checkout and Cloudflare Turnstile
  (`https://challenges.cloudflare.com`, the bot check on the public forms).
- `frame-src`: gateways and Turnstile (web); `'none'` (admin). `frame-ancestors 'none'`, `base-uri 'none'`,
  `object-src 'none'`, `form-action 'self'` (+ gateways on web).
- `upgrade-insecure-requests` when the site URL is https.

Every HTML page is rendered dynamically (both root layouts read the locale cookie), which a nonce needs.
The e2e test `packages/e2e/tests/security-headers.spec.ts` checks the headers on both apps, that the
nonce changes per response and matches the page's scripts, and that pages load with no CSP violation.
Unit tests: `packages/web-session/test/csp.test.ts`.

Set these on the web and admin servers in staging and production: `S3_PUBLIC_ENDPOINT_URL`,
`MEDIA_PUBLIC_BASE_URL`, `SITE_URL` (https), `MAPS_PROVIDER` (web). All are read per request at runtime.
