import { expect, test, type Page } from "@playwright/test";
import { ADMIN_URL, WEB_URL } from "../stack";

// Phase 11: security headers on web and admin (packages/web-session/src/csp.ts). The pages must still
// work under the strict CSP: no violation is reported while they load and hydrate.

function directive(csp: string, name: string): string[] {
  const found = csp
    .split(";")
    .map((d) => d.trim().split(/\s+/))
    .find(([k]) => k === name);
  return found ? found.slice(1) : [];
}

async function watchViolations(page: Page): Promise<string[]> {
  const violations: string[] = [];
  page.on("console", (msg) => {
    const text = msg.text();
    if (/Content Security Policy|Refused to (load|execute|apply|connect|frame)/i.test(text)) {
      violations.push(text);
    }
  });
  return violations;
}

for (const [app, base] of [
  ["web", WEB_URL],
  ["admin", ADMIN_URL],
] as const) {
  test(`${app}: strict CSP with a fresh nonce, HSTS, no framing, Permissions-Policy`, async ({
    page,
    request,
  }) => {
    const first = await request.get(`${base}/login`);
    const second = await request.get(`${base}/login`);
    expect(first.status()).toBe(200);
    const h = first.headers();
    const csp = h["content-security-policy"] ?? "";

    const script = directive(csp, "script-src");
    expect(script).toContain("'strict-dynamic'");
    expect(script.some((s) => s.startsWith("'nonce-"))).toBe(true);
    expect(script).not.toContain("'unsafe-inline'");
    expect(directive(csp, "frame-ancestors")).toEqual(["'none'"]);
    expect(directive(csp, "object-src")).toEqual(["'none'"]);
    expect(directive(csp, "base-uri")).toEqual(["'none'"]);
    // A new nonce on every response.
    expect(second.headers()["content-security-policy"]).not.toBe(csp);

    expect(h["strict-transport-security"]).toBe("max-age=63072000; includeSubDomains; preload");
    expect(h["x-frame-options"]).toBe("DENY");
    expect(h["x-content-type-options"]).toBe("nosniff");
    expect(h["permissions-policy"]).toContain("camera=()");
    expect(h["permissions-policy"]).toContain(
      app === "web" ? "geolocation=(self)" : "geolocation=()",
    );
    expect(h["x-powered-by"]).toBeUndefined();
    if (app === "admin") {
      expect(h["x-robots-tag"]).toBe("noindex, nofollow");
      // Its only frame is Turnstile on login.
      expect(directive(csp, "frame-src")).toEqual(["https://challenges.cloudflare.com"]);
    }

    // The page's own scripts carry the nonce from the header, and nothing is refused while it loads.
    const violations = await watchViolations(page);
    const response = await page.goto(`${base}/login`);
    const nonce = directive(response?.headers()["content-security-policy"] ?? "", "script-src")
      .find((s) => s.startsWith("'nonce-"))
      ?.slice(7, -1);
    const scriptNonces = await page.$$eval("script[src]", (els) =>
      els.map((e) => (e as HTMLScriptElement).nonce),
    );
    expect(scriptNonces.length).toBeGreaterThan(0);
    expect(scriptNonces.every((n) => n === nonce)).toBe(true);
    // Hydrated: the phone field responds to typing.
    await page.getByRole("textbox").first().fill("98");
    expect(violations).toEqual([]);
  });
}

test("web: the public search page loads under the CSP without violations", async ({ page }) => {
  const violations = await watchViolations(page);
  await page.goto(`${WEB_URL}/`);
  await page.waitForLoadState("networkidle");
  expect(violations).toEqual([]);
});

// Private pages are never indexed: X-Robots-Tag on the response (redirects included), a robots meta tag on
// the page, and a Disallow in robots.txt (PLAYBOOK N24). Public pages stay indexable.
test("private pages send noindex, nofollow; public pages do not", async ({ request }) => {
  const get = (url: string) => request.get(url, { maxRedirects: 0 });
  const privatePages = [
    `${WEB_URL}/owner`, // redirects to sign-in: the redirect carries the header too
    `${WEB_URL}/owner/login`,
    `${WEB_URL}/owner/payments`,
    `${WEB_URL}/account`,
    `${WEB_URL}/login`,
    `${WEB_URL}/signup`,
    `${WEB_URL}/bookings`,
    `${WEB_URL}/pay/not-a-real-pay-link-token`,
    `${WEB_URL}/payment/ng_000000000000000000000000`,
    `${ADMIN_URL}/login`,
    `${ADMIN_URL}/authority/requests`,
    `${ADMIN_URL}/authority-requests`,
  ];
  for (const url of privatePages) {
    const res = await get(url);
    expect(res.headers()["x-robots-tag"], url).toBe("noindex, nofollow");
    if (res.status() === 200) {
      const meta = /<meta name="robots" content="([^"]+)"/.exec(await res.text())?.[1] ?? "";
      expect(meta, url).toContain("noindex");
      expect(meta, url).toContain("nofollow");
    }
  }
  for (const url of [`${WEB_URL}/`, `${WEB_URL}/owners`, `${WEB_URL}/help`]) {
    expect((await get(url)).headers()["x-robots-tag"], url).toBeUndefined();
  }
  // Admin is disallowed everywhere; the web app disallows everything outside production (e2e runs locally).
  for (const base of [WEB_URL, ADMIN_URL]) {
    const robots = await (await get(`${base}/robots.txt`)).text();
    expect(robots, base).toMatch(/Disallow: \/\s*$/m);
  }
});
