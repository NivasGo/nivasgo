import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { MAILPIT_URL, WEB_URL } from "../stack";
import { en, loginWithOtp, openOwnerPage, useEnglish } from "../tests/helpers";

// Walk of the containerised app behind Caddy (docs/adr/0033, deploy/compose.local.yml): tenant search, listing with
// photos, schedule visit; owner photo + document upload, resized copies, document via presigned URL; messages in
// the QA log + allowlist mode. Screenshots at 390, 768 and 1440 to docs/qa/<QA_DIR>/.
//   $env:E2E_WEB_URL="https://nivasgo.localhost"; $env:E2E_ADMIN_URL="https://admin.nivasgo.localhost";
//   $env:E2E_MAILPIT_URL="http://localhost:8325"; pnpm --filter @nivasgo/e2e exec playwright test -c playwright.shots.config.ts aws-ready.shots.ts

const QA_DIR = process.env.QA_DIR ?? "2026-12-08-aws-ready";
const outDir = fileURLToPath(new URL(`../../../docs/qa/${QA_DIR}/`, import.meta.url));
const PROJECT = process.env.DEPLOY_PROJECT ?? "nivasgo-deploy-ci";
const PREFIX = "local-fresh-";
const OWNER = "+919000010001";
const TENANT = "+919000599999"; // allowlisted with the owner (NOTIFY_ALLOWLIST_PHONES)
const STRANGER = "+919000588888"; // not allowlisted: its code is logged, never sent
const PG = "Sri Sai Ladies Hostel";
const SIZES = [
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 1440, height: 900 },
] as const;
const PHOTO = fileURLToPath(
  new URL("../../../docs/design/photos/building-pink.jpg", import.meta.url),
);
const PDF = Buffer.from("%PDF-1.7\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");

test.describe.configure({ mode: "serial" });
test.setTimeout(600_000);
test.use({ ignoreHTTPSErrors: true, actionTimeout: 30_000, navigationTimeout: 90_000 });
mkdirSync(outDir, { recursive: true });

const problems: string[] = [];
function watch(page: Page): void {
  page.on("response", (r) => {
    if (
      r.status() >= 400 &&
      !r.url().includes("/_next/image?") &&
      !r.url().endsWith("/favicon.ico")
    ) {
      problems.push(`${r.status()} ${new URL(r.url()).pathname.replace(/[0-9a-f-]{36}/g, ":id")}`);
    }
  });
  page.on("requestfailed", (r) => {
    // ERR_ABORTED: a navigation or prefetch that the next click replaced, or the PDF that became a download.
    if (r.failure()?.errorText !== "net::ERR_ABORTED") {
      problems.push(`failed ${new URL(r.url()).host} ${r.failure()?.errorText}`);
    }
  });
  page.on("console", (m) => {
    if (m.type() === "error") problems.push(`console: ${m.text().slice(0, 160)}`);
  });
}

async function settle(page: Page): Promise<void> {
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
}

async function brokenImages(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      [...document.images].filter((i) => i.complete && i.naturalWidth === 0 && i.currentSrc !== "")
        .length,
  );
}

async function shots(page: Page, name: string): Promise<void> {
  for (const s of SIZES) {
    await page.setViewportSize(s);
    await settle(page);
    expect(await brokenImages(page), `${name} at ${s.width}: broken images`).toBe(0);
    await page.screenshot({
      path: `${outDir}${PREFIX}${name}-${s.width}.jpg`,
      fullPage: true,
      type: "jpeg",
      quality: 80,
    });
  }
}

function sql(query: string): string {
  return execFileSync(
    "docker",
    ["exec", `${PROJECT}-postgres-1`, "psql", "-U", "postgres", "-d", "nivasgo", "-Atc", query],
    {
      encoding: "utf8",
    },
  ).trim();
}

test("tenant and owner walk behind Caddy", async ({ browser }) => {
  sql("DELETE FROM rate_limit_events");
  const tenantCtx = await browser.newContext({ viewport: SIZES[0] });
  await useEnglish(tenantCtx);
  const tenant = await tenantCtx.newPage();
  watch(tenant);

  // Tenant: search and a listing with photos.
  await tenant.goto(`${WEB_URL}/search?city=hyderabad`);
  await expect(tenant.locator("main article").first()).toBeVisible();
  await shots(tenant, "search");
  await tenant.goto(`${WEB_URL}/search?city=hyderabad&q=sri%20sai%20ladies`);
  await tenant.locator("main article h2 a", { hasText: PG }).first().click();
  await expect(tenant).toHaveURL(/\/listing\//);
  await settle(tenant);
  expect(await tenant.locator("main img").count()).toBeGreaterThan(0);
  await shots(tenant, "listing");

  // Tenant: log in with a code, schedule a visit.
  await tenant.setViewportSize(SIZES[2]);
  const phone = TENANT;
  await loginWithOtp(tenant, WEB_URL, phone, { name: "Walk Tenant" });
  await tenant.goBack().catch(() => undefined);
  await tenant.goto(`${WEB_URL}/search?city=hyderabad&q=sri%20sai%20ladies`);
  await tenant.locator("main article h2 a", { hasText: PG }).first().click();
  await tenant
    .getByRole("link", { name: en("scheduleVisit") })
    .first()
    .click();
  await expect(tenant).toHaveURL(/\/request\?type=visit/);
  await tenant
    .getByRole("group", { name: en("visit.hours") })
    .getByRole("button")
    .first()
    .click();
  await tenant.getByLabel(en("visit.note")).fill("Walk through the AWS-ready stack");
  await shots(tenant, "schedule-visit");
  await tenant.getByRole("button", { name: /^Schedule visit · / }).click();
  // A rerun with the same (allowlisted) number: the first run's request is still open, which is the answer too.
  await tenant.waitForTimeout(3_000);
  if (!/\/bookings\?sent=1/.test(tenant.url())) {
    await expect(tenant.locator("main [role=alert]")).toContainText("already have an open request");
    await tenant.goto(`${WEB_URL}/bookings`);
  }
  await shots(tenant, "bookings");

  // Owner: photo and document upload through presigned URLs to MinIO (same browser path as S3).
  const ownerCtx = await browser.newContext({ viewport: SIZES[2] });
  await useEnglish(ownerCtx);
  const owner = await ownerCtx.newPage();
  watch(owner);
  await loginWithOtp(owner, WEB_URL, OWNER);
  await expect(owner).not.toHaveURL(/\/login/);
  await openOwnerPage(owner, "/owner/listing", PG);
  const before = Number(sql("SELECT count(*) FROM photos"));
  // "Add photos": the picked photo opens in the editor; nothing uploads until Save photo.
  await owner.getByTestId("photo-input").setInputFiles(PHOTO);
  const editor = owner.getByRole("dialog", { name: en("pe.title") });
  await expect(editor).toBeVisible();
  await editor.getByRole("button", { name: en("pe.save.one") }).click();
  await expect
    .poll(() => Number(sql("SELECT count(*) FROM photos")), { timeout: 60_000 })
    .toBe(before + 1);
  await expect(editor).toBeHidden({ timeout: 60_000 });
  const key = sql("SELECT storage_key FROM photos ORDER BY created_at DESC LIMIT 1");
  await shots(owner, "owner-listing-upload");

  await openOwnerPage(owner, "/owner/compliance", PG);
  const uploads = Number(sql("SELECT count(*) FROM uploads WHERE purpose = 'compliance_doc'"));
  await owner
    .locator('input[type="file"]')
    .first()
    .setInputFiles({ name: "licence.pdf", mimeType: "application/pdf", buffer: PDF });
  await expect
    .poll(() => Number(sql("SELECT count(*) FROM uploads WHERE purpose = 'compliance_doc'")), {
      timeout: 60_000,
    })
    .toBe(uploads + 1);
  await shots(owner, "owner-compliance-upload");

  // The worker's scan makes the document viewable; then it opens through a presigned URL (checked, audited, short).
  const upload = sql(
    "SELECT id FROM uploads WHERE purpose = 'compliance_doc' ORDER BY created_at DESC LIMIT 1",
  );
  await expect
    .poll(() => sql(`SELECT scan_status FROM uploads WHERE id = '${upload}'`), { timeout: 90_000 })
    .toBe("clean");
  const [served] = await Promise.all([
    owner.waitForEvent("response", (r) => r.url().includes("X-Amz-Signature")),
    owner.goto(`${WEB_URL}/owner/files/${upload}`).catch(() => undefined), // a PDF may start a download
  ]);
  expect(served.status()).toBe(200);
  expect(served.url()).toContain("X-Amz-Expires=300");
  expect(served.headers()["content-type"]).toBe("application/pdf");

  // Resized copies exist for the photo (thumb, card, full), private until approved.
  const objects = execFileSync(
    "docker",
    [
      "exec",
      `${PROJECT}-api-1`,
      "python",
      "-c",
      `from app import storage as s; k="${key}"; print([s.exists(k.replace(".webp", f"-{n}.webp")) for n in ("thumb","card")] + [s.exists(k)])`,
    ],
    { encoding: "utf8" },
  ).trim();
  expect(objects).toBe("[True, True, True]");

  // Messages (QA log + allowlist mode): an allowlisted number gets its code in the staging inbox; a stranger's is only
  // logged as "not on the allowlist" and nothing arrives.
  const asked = await owner.evaluate(async (phone) => {
    const r = await fetch("/api/v1/auth/otp/request", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ phone, language: "en" }),
    });
    return r.status;
  }, STRANGER);
  expect(asked).toBe(202); // the API through Caddy's /api prefix
  await owner.waitForTimeout(8_000);
  const logs = spawnSync("docker", ["logs", `${PROJECT}-worker-1`, "--tail", "400"], {
    encoding: "utf8",
  });
  const worker = `${logs.stdout}${logs.stderr}`;
  expect(worker).toContain("not on the allowlist");
  expect(worker).not.toContain(STRANGER);
  const inbox = (await (await fetch(`${MAILPIT_URL}/api/v1/messages?limit=100`)).json()) as {
    messages: { Subject: string }[];
  };
  expect(inbox.messages.some((m) => m.Subject.includes("SMS to +91XXXXXX8888"))).toBe(false);
  expect(inbox.messages.some((m) => m.Subject.includes("SMS to +91XXXXXX9999"))).toBe(true);
  console.log("allowlist: tenant code delivered to the inbox, stranger's code logged and not sent");

  console.log(`requests with problems: ${problems.length}\n${[...new Set(problems)].join("\n")}`);
  expect(problems.filter((p) => !p.startsWith("console:"))).toEqual([]);
  await tenantCtx.close();
  await ownerCtx.close();
});
