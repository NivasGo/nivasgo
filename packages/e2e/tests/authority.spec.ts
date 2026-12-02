import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { generate } from "otplib";
import { ADMIN_URL, WEB_URL, compose, randomPhone } from "../stack";
import { en, loginWithOtp, useEnglish } from "./helpers";

// Phase 9 (docs/adr/0023): a platform admin sets up a police organisation and an officer; the officer
// sees compliance for their zone (no resident data), asks for one hostel's register with a legal
// reference; two different admins approve; the officer then sees the residents and exports a watermarked PDF.

const PG = "Sri Sai Ladies Hostel"; // seeded in Gachibowli, with residents

const shot = (page: Page, name: string) =>
  page.screenshot({
    path: `screenshots/phase-9/${name}.jpg`,
    type: "jpeg",
    quality: 70,
    fullPage: true,
  });

const opened: BrowserContext[] = [];
test.afterEach(async () => {
  await Promise.all(opened.splice(0).map((c) => c.close()));
});

async function newPage(browser: Browser, viewport = { width: 1280, height: 900 }) {
  const context = await browser.newContext({ viewport, acceptDownloads: true });
  opened.push(context);
  await useEnglish(context);
  return context.newPage();
}

const sql = (q: string) =>
  compose("db", "psql", "-U", "postgres", "-d", "nivasgo", "-qtAc", q).trim();

/** OTP login, then TOTP enrolment (first login); lands where the console sends this person. */
async function consoleLogin(
  browser: Browser,
  phone: string,
  viewport?: { width: number; height: number },
) {
  const page = await newPage(browser, viewport);
  await loginWithOtp(page, ADMIN_URL, phone);
  await page.getByRole("button", { name: en("mfa.start") }).click();
  const secret = (await page.locator("code").first().innerText()).replace(/\s/g, "");
  await page.getByLabel(en("login.code")).fill(await generate({ secret }));
  await page.getByRole("button", { name: en("mfa.confirm") }).click();
  await page.getByRole("button", { name: en("mfa.continue") }).click();
  return page;
}

async function platformAdmin(browser: Browser, name: string) {
  const phone = randomPhone();
  compose(
    "api",
    "python",
    "-m",
    "scripts.bootstrap",
    "--admin",
    "--owner",
    name,
    "--phone",
    phone,
    "--language",
    "en",
  );
  const page = await consoleLogin(browser, phone);
  await expect(page).toHaveURL(`${ADMIN_URL}/dashboard`);
  return page;
}

test("authority: zone compliance without resident data; register request with two approvals; watermarked export", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const admin = await platformAdmin(browser, "E2E Admin One");

  // 1. An organisation for Gachibowli, and an officer.
  const orgName = `E2E Police ${Date.now() % 100000}`;
  await admin.goto(`${ADMIN_URL}/authority-orgs?city=hyderabad`, { waitUntil: "networkidle" });
  await admin.getByLabel(en("authp.orgName")).fill(orgName);
  await admin.getByLabel(en("authp.jurisdictionName")).fill("Gachibowli Zone");
  await admin.getByRole("checkbox", { name: "Gachibowli", exact: true }).last().check();
  await admin.getByRole("button", { name: en("authp.createOrg") }).click();
  const card = admin.locator("section", { hasText: orgName });
  await expect(card).toBeVisible();
  // An officer signs in first and verifies an official email (gov.in / nic.in); the admin then records
  // how the officer was verified.
  const officerPhone = randomPhone();
  sql(`INSERT INTO users (phone, email, email_verified_at)
       VALUES ('${officerPhone}', 'e2e-${officerPhone.slice(-6)}@police.example.gov.in', now())`);
  await card.getByLabel(en("authp.officerPhone")).fill(officerPhone.slice(3));
  await card.getByLabel(en("authp.verificationNote")).fill("Letter from the SHO, ref E2E/1");
  await card.getByRole("button", { name: en("authp.addOfficer") }).click();
  await expect(card).toContainText(en("authp.officers", { n: 1 }));
  await shot(admin, "admin-authority-orgs");

  // 2. The officer: authority portal only, compliance for the zone, no resident data.
  const officer = await consoleLogin(browser, officerPhone);
  await expect(officer).toHaveURL(`${ADMIN_URL}/authority`);
  await expect(officer.getByRole("heading", { name: en("authp.homeTitle") })).toBeVisible();
  const nav = officer.getByRole("navigation", { name: en("admin.nav.label") });
  await expect(nav.getByRole("link")).toHaveCount(2); // portal + requests, nothing else
  await expect(officer.locator("table")).toContainText(PG);
  const residentName =
    sql(`SELECT res.full_name FROM stays s JOIN residents res ON res.id = s.resident_id
     JOIN beds b ON b.id = s.bed_id JOIN rooms r ON r.id = b.room_id JOIN properties p ON p.id = r.property_id
     WHERE p.name = '${PG}' AND s.move_out_date IS NULL LIMIT 1`);
  expect(residentName.length).toBeGreaterThan(2);
  await expect(officer.locator("main")).not.toContainText(residentName);
  await shot(officer, "authority-zone");
  const compliancePdf = officer.waitForEvent("download");
  await officer.getByRole("link", { name: en("authp.exportWatermarked") }).click();
  expect((await compliancePdf).suggestedFilename()).toMatch(/\.pdf$/);
  await officer.goto(`${ADMIN_URL}/dashboard`);
  await expect(officer).toHaveURL(`${ADMIN_URL}/authority`); // the admin overview is not theirs

  // 3. A register request with a legal reference.
  await officer.goto(`${ADMIN_URL}/authority/requests`, { waitUntil: "networkidle" });
  await officer
    .getByLabel(en("authp.legalReference"))
    .fill("FIR 214/2026, PS Gachibowli, s.94 BNSS");
  await officer.locator('select[name="purpose"]').selectOption("investigation");
  await officer.getByRole("radio", { name: en("authp.scope.register") }).check();
  await officer.locator('select[name="property_id"]').selectOption({ label: `${PG} · Gachibowli` });
  await officer.getByRole("radio", { name: en("authp.hours", { hours: 24 }) }).check();
  await shot(officer, "authority-request-form");
  await officer.getByRole("button", { name: en("authp.submit") }).click();
  await expect(officer).toHaveURL(/\/authority\/requests\/[0-9a-f-]{36}$/);
  const reference = (await officer.getByRole("heading", { level: 1 }).innerText()).trim();
  expect(reference).toMatch(/^REQ-\d+$/);
  await expect(officer.locator("main")).toContainText(en("authp.status.waiting", { n: 0 }));
  await expect(officer.locator("table")).toHaveCount(0);

  // 4. Two different admins approve.
  const approveIn = async (page: Page) => {
    await page.goto(`${ADMIN_URL}/authority-requests`, { waitUntil: "networkidle" });
    const item = page.locator("section", { hasText: reference });
    await item.getByRole("button", { name: en("authp.approve"), exact: true }).click();
    return item;
  };
  await admin.goto(`${ADMIN_URL}/authority-requests`, { waitUntil: "networkidle" });
  await expect(admin.locator("section", { hasText: reference })).toContainText(
    en("authp.matchingNow"),
  ); // approvers see how many people the request covers (a number only)
  await approveIn(admin);
  await expect(admin.locator("section", { hasText: reference })).toContainText(
    en("authp.status.waiting", { n: 1 }),
  );
  await shot(admin, "admin-authority-queue");
  const second = await platformAdmin(browser, "E2E Admin Two");
  await approveIn(second);
  await expect(second.locator("section", { hasText: reference })).toHaveCount(0); // moved to "open"

  // 5. The officer sees the residents (read-only) and exports a watermarked PDF.
  await officer.reload({ waitUntil: "networkidle" });
  await expect(officer.locator("table")).toContainText(residentName);
  await expect(officer.locator("main")).toContainText(en("authp.readOnly"));
  await shot(officer, "authority-residents");
  const residentsPdf = officer.waitForEvent("download");
  await officer.getByRole("link", { name: en("authp.exportWatermarked") }).click();
  expect((await residentsPdf).suggestedFilename()).toMatch(/\.pdf$/);
  expect(
    Number(
      sql(`SELECT count(*) FROM authority_exports e JOIN authority_requests r ON r.id = e.request_id
       WHERE r.number = ${reference.slice(4)}`),
    ),
  ).toBe(1);
  expect(
    Number(
      sql(`SELECT count(*) FROM audit_log WHERE action = 'authority.residents_view'
       AND detail->>'reference' = '${reference}'`),
    ),
  ).toBeGreaterThan(0);
});

test("the transparency report page is public and fits a 360px phone", async ({ browser }) => {
  const page = await newPage(browser, { width: 360, height: 800 });
  await page.goto(`${WEB_URL}/transparency`);
  await expect(page.getByRole("heading", { level: 1, name: en("tp.title") })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await shot(page, "transparency-360");
});
