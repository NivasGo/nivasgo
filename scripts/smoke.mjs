#!/usr/bin/env node
// Post-deploy smoke test (docs/runbooks/deploy-and-smoke.md). Read-only: it never logs in, never writes,
// never sends a message. Run after every staging or production deploy; a failure exits non-zero.
//
//   API_URL=https://api.staging.example WEB_URL=https://staging.example ADMIN_URL=https://admin.staging.example \
//     SMOKE_ENV=staging EXPECT_VERSION=0.11.0 node scripts/smoke.mjs
//
// ORIGIN_AUTH=<ORIGIN_SHARED_SECRET> only when checking the origins directly (web, admin and API addresses, not
// through Cloudflare): sent as X-Origin-Auth on every request, as Cloudflare would.
//
// Node 24 (built-in fetch), no dependencies.

const API = need("API_URL");
const WEB = need("WEB_URL");
const ADMIN = need("ADMIN_URL");
const CITY = process.env.CITY ?? "hyderabad";
const ENV = process.env.SMOKE_ENV ?? "staging"; // "staging" | "production"
const HTTPS = [API, WEB, ADMIN].every((u) => u.startsWith("https://"));
// Checking an origin directly (Railway's own *.up.railway.app address, or CI's ci-railway job) instead of
// through Cloudflare: send the origin secret the way Cloudflare's Transform Rule does. Never printed.
const ORIGIN_AUTH = process.env.ORIGIN_AUTH ?? "";

function need(name) {
  const v = process.env[name];
  if (!v) {
    console.error(`Set ${name}`);
    process.exit(2);
  }
  return v.replace(/\/$/, "");
}

const results = [];
async function check(name, fn) {
  const started = Date.now();
  try {
    await fn();
    results.push({ name, ok: true, ms: Date.now() - started });
  } catch (e) {
    results.push({ name, ok: false, ms: Date.now() - started, error: String(e?.message ?? e) });
  }
}
function assert(cond, message) {
  if (!cond) throw new Error(message);
}
async function get(url, init) {
  const headers = ORIGIN_AUTH ? { "X-Origin-Auth": ORIGIN_AUTH } : {};
  const r = await fetch(url, {
    redirect: "manual",
    signal: AbortSignal.timeout(10_000),
    headers,
    ...init,
  });
  return r;
}
// Personal data must never appear in public responses (CLAUDE.md privacy rules).
const PII = [
  /\+?91[6-9]\d{9}\b/,
  /\b[6-9]\d{9}\b/,
  /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/,
];
function noPersonalData(text, where) {
  for (const p of PII) assert(!p.test(text), `${where}: looks like personal data (${p})`);
}

let slug = null;

await check("API health: up, database ok, expected version", async () => {
  const r = await get(`${API}/v1/health`);
  assert(r.status === 200, `status ${r.status}`);
  const body = await r.json();
  assert(body.database === "ok", `database ${body.database}`);
  if (process.env.EXPECT_VERSION) {
    assert(body.version === process.env.EXPECT_VERSION, `version ${body.version}`);
  }
});

await check("Public search returns listings with no personal data or coordinates", async () => {
  const r = await get(`${API}/v1/public/listings?city=${CITY}&limit=10`);
  assert(r.status === 200, `status ${r.status}`);
  const text = await r.text();
  noPersonalData(text, "search");
  const body = JSON.parse(text);
  assert(Array.isArray(body.items), "no items array");
  for (const item of body.items) {
    for (const banned of ["address", "contact_phone", "location", "lat", "lng", "phone", "email"]) {
      assert(!(banned in item), `search item has "${banned}"`);
    }
  }
  slug = body.items[0]?.slug ?? null;
});

await check("A listing page has no address or personal data", async () => {
  if (!slug) return; // an empty environment (fresh staging) has nothing to open
  const r = await get(`${API}/v1/public/listings/${slug}`);
  assert(r.status === 200, `status ${r.status}`);
  const text = await r.text();
  noPersonalData(text, "listing");
  const body = JSON.parse(text);
  assert(!("address" in body) && !("contact_phone" in body), "listing exposes address or phone");
});

await check("Protected endpoints refuse anonymous callers", async () => {
  for (const path of [
    "/v1/me",
    "/v1/admin/users/00000000-0000-4000-8000-000000000000",
    "/v1/owner/requests",
  ]) {
    const r = await get(`${API}${path}`);
    assert(r.status === 401, `${path}: status ${r.status}`);
    const ct = r.headers.get("content-type") ?? "";
    assert(ct.includes("application/problem+json"), `${path}: content-type ${ct}`);
  }
});

await check("Unknown API paths answer problem+json 404 without a stack trace", async () => {
  const r = await get(`${API}/v1/does-not-exist`);
  assert(r.status === 404, `status ${r.status}`);
  const text = await r.text();
  assert(!/Traceback|File "\//.test(text), "stack trace in the response");
});

for (const [app, base] of [
  ["web", WEB],
  ["admin", ADMIN],
]) {
  await check(`${app}: login page with strict CSP (nonce) and security headers`, async () => {
    const r = await get(`${base}/login`);
    assert(r.status === 200, `status ${r.status}`);
    const h = r.headers;
    const csp = h.get("content-security-policy") ?? "";
    assert(/script-src [^;]*'nonce-[^']+'/.test(csp), "CSP without a nonce");
    assert(csp.includes("'strict-dynamic'"), "CSP without strict-dynamic");
    assert(csp.includes("frame-ancestors 'none'"), "CSP allows framing");
    assert(!/script-src [^;]*'unsafe-inline'/.test(csp), "CSP allows inline scripts");
    if (HTTPS) {
      assert(!/'unsafe-eval'/.test(csp), "CSP allows eval (a development build?)");
      assert((h.get("strict-transport-security") ?? "").includes("max-age=63072000"), "no HSTS");
    }
    assert(h.get("x-frame-options") === "DENY", "X-Frame-Options");
    assert(h.get("x-content-type-options") === "nosniff", "nosniff");
    assert((h.get("permissions-policy") ?? "").includes("camera=()"), "Permissions-Policy");
    assert(!h.get("x-powered-by"), "X-Powered-By present");
    if (app === "admin") assert(h.get("x-robots-tag") === "noindex, nofollow", "admin indexable");
    const html = await r.text();
    assert(html.includes("<html"), "not an HTML page");
  });
}

await check("web: home page renders", async () => {
  const r = await get(`${WEB}/`);
  assert(r.status === 200, `status ${r.status}`);
  noPersonalData(await r.text(), "home page");
});

await check(
  "web: robots.txt (staging: nothing indexed; production: private areas excluded)",
  async () => {
    const r = await get(`${WEB}/robots.txt`);
    assert(r.status === 200, `status ${r.status}`);
    const text = await r.text();
    if (ENV === "production") {
      assert(/Disallow: \/owner/.test(text), "robots.txt does not disallow /owner");
    } else {
      assert(/^Disallow: \/\s*$/m.test(text), `${ENV} must not be indexed (Disallow: /)`);
    }
  },
);

// SMOKE_NO_HTTP=1 when nothing answers plain HTTP (CI's deploy-stack job: Caddy does the redirect on the box).
if (HTTPS && process.env.SMOKE_NO_HTTP !== "1") {
  await check("HTTP redirects to HTTPS", async () => {
    for (const base of [WEB, ADMIN, API]) {
      const r = await get(base.replace("https://", "http://") + "/");
      assert([301, 302, 307, 308].includes(r.status), `${base}: status ${r.status}`);
      assert((r.headers.get("location") ?? "").startsWith("https://"), `${base}: not to https`);
    }
  });
}

const failed = results.filter((r) => !r.ok);
for (const r of results) {
  console.log(`${r.ok ? "ok  " : "FAIL"} ${r.name} (${r.ms} ms)${r.ok ? "" : `\n     ${r.error}`}`);
}
console.log(`\n${results.length - failed.length} passed, ${failed.length} failed`);
process.exit(failed.length ? 1 : 0);
