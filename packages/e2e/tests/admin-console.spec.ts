import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { generate } from "otplib";
import { bootstrapAccount, ADMIN_URL, WEB_URL, compose, randomPhone } from "../stack";
import { en, logIn, useEnglish, screenshot } from "./helpers";

// Phase 8: the admin console. A platform admin works through the sections; a tenant downloads their
// data and asks for erasure, which the admin carries out.

const shot = (page: Page, name: string) => screenshot(page, "phase-8", name, { fullPage: true });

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

async function platformAdmin(browser: Browser, viewport?: { width: number; height: number }) {
  const phone = randomPhone();
  bootstrapAccount("--admin", "--owner", "E2E Admin", "--phone", phone, "--language", "en");
  const page = await newPage(browser, viewport);
  await logIn(page, ADMIN_URL, phone);
  await page.getByRole("button", { name: en("mfa.start") }).click();
  const secret = (await page.locator("code").first().innerText()).replace(/\s/g, "");
  await page.getByLabel(en("login.code")).fill(await generate({ secret }));
  await page.getByRole("button", { name: en("mfa.continue") }).click();
  await expect(page).toHaveURL(`${ADMIN_URL}/dashboard`);
  return page;
}

test("platform admin: overview, listings, flags, finance, templates, integrations, audit", async ({
  browser,
}) => {
  const page = await platformAdmin(browser);
  const nav = page.getByRole("navigation", { name: en("admin.nav.label") });
  for (const key of [
    "admin.nav.verification",
    "admin.nav.listings",
    "admin.nav.finance",
    "admin.nav.users",
    "admin.nav.audit",
  ] as const) {
    await expect(nav.getByRole("link", { name: en(key) })).toBeVisible();
  }
  await expect(
    page.getByRole("link", { name: new RegExp(en("admin.ov.documents")) }),
  ).toBeVisible();
  await shot(page, "admin-overview");

  // Listings: suspend a seeded PG with a reason, then reinstate it.
  await nav.getByRole("link", { name: en("admin.nav.listings") }).click();
  await page.getByLabel(en("admin.lst.search")).fill("Students");
  await page.getByRole("button", { name: en("admin.find") }).click();
  const card = page.locator("main li").filter({ hasText: "Students" }).first();
  const name = (await card.locator("p").first().innerText()).split(" · ")[0]!.trim();
  await card.getByLabel(en("admin.reasonOwner")).fill("Photos show a different building");
  await card.getByRole("button", { name: en("admin.lst.suspend") }).click();
  // The action reloads the list: wait until the PG has left "In search" before moving on.
  await expect(page.locator("main li").filter({ hasText: name })).toHaveCount(0);
  await page.goto(`${ADMIN_URL}/listings?state=suspended`);
  const suspended = page.locator("main li").filter({ hasText: name });
  await expect(suspended.getByText(/Photos show a different building/)).toBeVisible();
  await shot(page, "admin-listings-suspended");
  await suspended.getByRole("button", { name: en("admin.lst.reinstate") }).click();
  await expect(page.locator("main li").filter({ hasText: name })).toHaveCount(0);
  sql(`UPDATE properties SET listed = true WHERE name = '${name.replace(/'/g, "''")}'`); // owner relists

  // Feature switch: off with a reason, then back on.
  await nav.getByRole("link", { name: en("admin.nav.flags") }).click();
  const flag = page.locator("main li").filter({ hasText: "reviews.writing" });
  await flag.getByLabel(en("admin.flags.reason")).fill("E2E check of the switch");
  await flag.getByRole("button", { name: en("admin.flags.turnOff") }).click();
  await expect(flag.getByText(en("admin.flags.off"), { exact: true })).toBeVisible();
  await flag.getByLabel(en("admin.flags.reason")).fill("E2E check done");
  await flag.getByRole("button", { name: en("admin.flags.turnOn") }).click();
  await expect(flag.getByText(en("admin.flags.on"), { exact: true })).toBeVisible();

  // Finance, templates, integrations.
  await nav.getByRole("link", { name: en("admin.nav.finance") }).click();
  await expect(page.getByText(en("admin.fin.paid30"))).toBeVisible();
  await page.getByRole("button", { name: en("admin.fin.reconcile") }).click();
  await expect(page.locator("main").getByRole("alert")).toHaveCount(0);
  await shot(page, "admin-finance");
  await page.goto(`${ADMIN_URL}/finance?view=accounts`);
  await expect(page.getByText(en("admin.op.intro"))).toBeVisible();

  await nav.getByRole("link", { name: en("admin.nav.messages") }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(en("admin.nav.templates"));
  await page.getByLabel(en("admin.tpl.event")).fill("integration.");
  await page.getByRole("button", { name: en("admin.find") }).click();
  await expect(page.getByRole("cell", { name: "integration.test" }).first()).toBeVisible();

  await nav.getByRole("link", { name: en("admin.nav.integrations") }).click();
  const sms = page.locator("main section").filter({ hasText: en("admin.int.service.sms") });
  await sms.getByRole("button", { name: en("admin.int.test") }).click();
  await expect(page.getByRole("status")).toContainText("••••");
  await shot(page, "admin-integrations");

  // The audit log shows what just happened, newest first.
  await nav.getByRole("link", { name: en("admin.nav.audit") }).click();
  await page.getByLabel(en("admin.audit.action")).fill("flag.");
  await page.getByRole("button", { name: en("admin.find") }).click();
  await expect(page.getByText("reason=E2E check done").first()).toBeVisible();
  await shot(page, "admin-audit");
});

test("a tenant downloads their data and asks for erasure; the admin erases the account", async ({
  browser,
}) => {
  const phone = randomPhone();
  const tenant = await newPage(browser, { width: 390, height: 844 });
  await logIn(tenant, WEB_URL, phone);
  await expect(tenant).not.toHaveURL(/\/login/);
  await tenant.goto(`${WEB_URL}/account`);
  await expect(tenant.getByRole("heading", { level: 1, name: en("account.title") })).toBeVisible();
  const download = tenant.waitForEvent("download");
  await tenant.getByRole("link", { name: en("account.download") }).click();
  expect((await download).suggestedFilename()).toBe("nivasgo-my-data.json");

  await tenant.getByRole("button", { name: en("account.erase") }).click();
  await tenant.getByLabel(en("account.eraseReason")).fill("Moving to another city");
  await tenant.getByRole("button", { name: en("account.eraseConfirm") }).click();
  const pendingText = en("account.erasePending", { date: "@" }).split("@")[0]!.trim();
  await expect(tenant.getByRole("status")).toContainText(pendingText);
  await shot(tenant, "tenant-account-erasure-requested");

  const admin = await platformAdmin(browser);
  await admin.goto(`${ADMIN_URL}/users?view=requests`);
  const request = admin.locator("main li").filter({ hasText: "Moving to another city" });
  await expect(request).toBeVisible();
  await shot(admin, "admin-data-requests");
  await request.getByRole("button", { name: en("admin.usr.erase") }).click();
  await expect(admin.locator("main li").filter({ hasText: "Moving to another city" })).toHaveCount(
    0,
  );

  // The account is gone: the phone finds nobody, and the tenant's session has ended.
  // Find a person is a POST: the number never appears in the URL (only ?none=1 or account ids).
  await admin.goto(`${ADMIN_URL}/users`);
  await admin.getByLabel(en("admin.usr.phone")).fill(phone.slice(3));
  await admin.getByRole("button", { name: en("admin.find"), exact: true }).click();
  await expect(admin.getByText(en("admin.usr.none"))).toBeVisible();
  expect(admin.url()).not.toContain(phone.slice(3));
  await tenant.goto(`${WEB_URL}/account`);
  await expect(tenant).toHaveURL(/\/login/);
});

test.describe("phone (360px)", () => {
  test("the admin console fits a small screen", async ({ browser }) => {
    const page = await platformAdmin(browser, { width: 360, height: 780 });
    for (const path of ["/dashboard", "/verification", "/finance", "/users?view=requests"]) {
      await page.goto(`${ADMIN_URL}${path}`);
      const width = await page.evaluate(() => document.documentElement.scrollWidth);
      expect(width, path).toBeLessThanOrEqual(360);
    }
    await shot(page, "admin-360-requests");
  });
});

test("the console is English unless Telugu was picked in the console (not on the public site)", async ({
  browser,
}) => {
  const context = await browser.newContext();
  opened.push(context);
  // Telugu picked on the public site: cookies ignore ports, so locally both apps would see this one.
  await context.addCookies([
    { name: "nivasgo-locale", value: "te", url: WEB_URL },
    { name: "nivasgo-locale", value: "te", url: ADMIN_URL },
  ]);
  const page = await context.newPage();
  await page.goto(`${ADMIN_URL}/login`);
  await expect(page.getByRole("heading", { name: en("admin.login.title") })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  // The console's own switch still gives Telugu.
  await page.getByRole("button", { name: /తెలుగు/ }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "te");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("lang", "te");
});
