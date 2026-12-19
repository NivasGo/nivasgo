/**
 * Security headers for the web and admin apps (Phase 11, docs/security/headers.md).
 *
 * Content-Security-Policy is strict and built per request with a fresh nonce (the session proxy sets it on
 * the request, where Next.js reads it to tag its own scripts, and on the response):
 * - script-src: only scripts carrying the nonce, plus what they load ('strict-dynamic'). No host
 *   allow-list, no 'unsafe-inline'; 'unsafe-eval' only in development (React's dev build needs it).
 * - Everything else is listed per app: the API is reached through the app's own server (same origin);
 *   the browser talks directly only to the storage origin (presigned uploads/downloads), the maps provider
 *   and, on the web app, the payment gateway's checkout.
 * - frame-ancestors 'none' (never framed), base-uri 'none', object-src 'none'.
 */

export type AppKind = "web" | "admin";

export type CspInput = {
  nonce: string;
  app: AppKind;
  /** Development server: allow eval and the dev websocket; no https upgrade. */
  dev: boolean;
  /** The app is served over https (adds upgrade-insecure-requests). */
  https: boolean;
  /** Origin of presigned storage URLs, e.g. https://s3.ap-south-2.amazonaws.com (MinIO locally). */
  storageOrigin?: string;
  /** Public media CDN origin (approved photos). */
  mediaOrigin?: string;
  /** "google" | "ola" | "mappls" | "" (web only). */
  mapsProvider?: string;
};

const MAPS: Record<
  string,
  { connect: string[]; img: string[]; style?: string[]; font?: string[] }
> = {
  google: {
    connect: ["https://maps.googleapis.com", "https://*.googleapis.com", "https://*.gstatic.com"],
    img: ["https://*.googleapis.com", "https://*.gstatic.com", "https://*.google.com"],
    // Google's map controls load their stylesheet and Roboto from these.
    style: ["https://fonts.googleapis.com"],
    font: ["https://fonts.gstatic.com"],
  },
  ola: {
    connect: ["https://api.olamaps.io", "https://www.unpkg.com"],
    img: ["https://api.olamaps.io"],
  },
  mappls: {
    connect: ["https://*.mappls.com"],
    img: ["https://*.mappls.com"],
  },
};

// Cloudflare Turnstile on the forms anyone can send and on login (web and admin). Its script is added by our nonce'd code
// ('strict-dynamic'); the widget is an iframe from this origin.
const TURNSTILE = "https://challenges.cloudflare.com";

// Razorpay's checkout and Cashfree's hosted page (web only).
const GATEWAYS = {
  connect: [
    "https://api.razorpay.com",
    "https://lumberjack.razorpay.com",
    "https://*.cashfree.com",
  ],
  frame: ["https://api.razorpay.com", "https://checkout.razorpay.com", "https://*.cashfree.com"],
  form: ["https://api.razorpay.com", "https://*.cashfree.com"],
};

function origin(value: string | undefined): string[] {
  if (!value) return [];
  try {
    return [new URL(value).origin];
  } catch {
    return [];
  }
}

export function contentSecurityPolicy(i: CspInput): string {
  const web = i.app === "web";
  const maps = web
    ? (MAPS[i.mapsProvider ?? ""] ?? { connect: [], img: [] })
    : { connect: [], img: [] };
  const mapStyle = "style" in maps ? (maps.style ?? []) : [];
  const mapFont = "font" in maps ? (maps.font ?? []) : [];
  const storage = origin(i.storageOrigin);
  const media = origin(i.mediaOrigin);
  const directives: [string, string[]][] = [
    ["default-src", ["'self'"]],
    [
      "script-src",
      ["'self'", `'nonce-${i.nonce}'`, "'strict-dynamic'", ...(i.dev ? ["'unsafe-eval'"] : [])],
    ],
    // Inline styles: Next.js, next/font and the map SDKs inject them; scripts stay nonce-only.
    ["style-src", ["'self'", "'unsafe-inline'", ...mapStyle]],
    ["img-src", ["'self'", "data:", "blob:", ...storage, ...media, ...maps.img]],
    ["font-src", ["'self'", "data:", ...mapFont]],
    [
      "connect-src",
      [
        "'self'",
        ...storage,
        ...maps.connect,
        ...(web ? GATEWAYS.connect : []),
        TURNSTILE,
        ...(i.dev ? ["ws:", "wss:"] : []),
      ],
    ],
    ["frame-src", [...(web ? GATEWAYS.frame : []), TURNSTILE]],
    ["worker-src", ["'self'", "blob:"]],
    ["form-action", ["'self'", ...(web ? GATEWAYS.form : [])]],
    ["frame-ancestors", ["'none'"]],
    ["base-uri", ["'none'"]],
    ["object-src", ["'none'"]],
    ["manifest-src", ["'self'"]],
  ];
  const parts = directives.map(([k, v]) => `${k} ${[...new Set(v)].join(" ")}`);
  if (i.https && !i.dev) parts.push("upgrade-insecure-requests");
  return parts.join("; ");
}

/** Static headers for every response (set in next.config). */
export function securityHeaders(app: AppKind): { key: string; value: string }[] {
  const web = app === "web";
  return [
    { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "X-Frame-Options", value: "DENY" },
    { key: "Referrer-Policy", value: web ? "strict-origin-when-cross-origin" : "no-referrer" },
    {
      key: "Permissions-Policy",
      // "Near me" on the web app uses the device location in the browser only (ADR 0016).
      value: [
        "camera=()",
        "microphone=()",
        `geolocation=(${web ? "self" : ""})`,
        "payment=()",
        "usb=()",
        "serial=()",
        "bluetooth=()",
        "browsing-topics=()",
        "interest-cohort=()",
      ].join(", "),
    },
    // Razorpay's checkout opens a popup that must be able to report back; admin has no popups.
    { key: "Cross-Origin-Opener-Policy", value: web ? "same-origin-allow-popups" : "same-origin" },
    { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
    { key: "X-DNS-Prefetch-Control", value: "off" },
    ...(web ? [] : [{ key: "X-Robots-Tag", value: NOINDEX }]),
  ];
}

/**
 * Web pages that must never be indexed: signed-in areas, sign-in and sign-up, pay links and one-time
 * links. They get `X-Robots-Tag: noindex, nofollow` (proxy), a robots meta tag (each page's metadata) and a
 * Disallow line in robots.txt. Admin (including every authority page) is never indexed at all.
 * Prefixes match whole path segments: "/owner" covers "/owner/payments" but not the public "/owners".
 */
export const WEB_NOINDEX_PREFIXES = [
  "/owner",
  "/account",
  "/login",
  "/signup",
  "/forgot-password",
  "/reset-password",
  "/verify-email",
  "/pay",
  "/payment",
  "/bookings",
  "/shortlist",
  "/reviews/new",
] as const;

/** Also private: the request form under a public listing. */
const WEB_NOINDEX_PATTERNS = [/^\/listing\/[^/]+\/request(\/|$)/];

export const NOINDEX = "noindex, nofollow";

/** Whether a page of this app must carry `X-Robots-Tag: noindex, nofollow`. */
export function isNoindexPath(app: AppKind, pathname: string): boolean {
  if (app !== "web") return true;
  return (
    WEB_NOINDEX_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`)) ||
    WEB_NOINDEX_PATTERNS.some((re) => re.test(pathname))
  );
}

/** robots.txt Disallow lines for the web app (production); "$" ends a path for Google and Bing. */
export function webRobotsDisallow(): string[] {
  return [
    ...WEB_NOINDEX_PREFIXES.flatMap((p) => [`${p}$`, `${p}/`]),
    "/listing/*/request",
    "/search",
    "/api/",
  ];
}

/** A fresh nonce: 128 random bits, base64. */
export function newNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes));
}

/** The CSP for this app from the server's environment (read per request; no rebuild to change it). */
export function cspFromEnv(app: AppKind, nonce: string): string {
  const env = process.env;
  return contentSecurityPolicy({
    nonce,
    app,
    dev: env.NODE_ENV === "development",
    https: (env.SITE_URL ?? "").startsWith("https://"),
    // The same variables the API uses for presigned URLs and public photo URLs.
    storageOrigin: env.S3_PUBLIC_ENDPOINT_URL ?? "http://localhost:9100",
    mediaOrigin:
      env.MEDIA_CDN_URL ?? env.MEDIA_PUBLIC_BASE_URL ?? "http://localhost:9100/nivasgo-media",
    // The browser map's vendor (web; the same MAPS_PROVIDER the API uses).
    mapsProvider: env.MAPS_PROVIDER ?? "",
  });
}
