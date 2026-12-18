import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { SEED_OWNER_PHONE, WEB_URL, clearRateLimits, randomPhone } from "../stack";
import { t } from "@nivasgo/i18n";
import { en, logIn, openOwnerPage, useEnglish, screenshot } from "./helpers";

// Phase 5: the owner console. Uses the seeded owner (+91 90000 10001) and their first PG.

const shot = (page: Page, name: string) => screenshot(page, "phase-5", name, { fullPage: true });

const opened: BrowserContext[] = [];
test.afterEach(async () => {
  await Promise.all(opened.splice(0).map((c) => c.close()));
});

async function personPage(
  browser: Browser,
  phone: string,
  viewport = { width: 1280, height: 900 },
) {
  const context = await browser.newContext({ viewport });
  opened.push(context);
  await useEnglish(context);
  const page = await context.newPage();
  // Every login: the suite sends more codes than the per-IP hourly limit allows (local and CI only).
  clearRateLimits();
  await logIn(page, WEB_URL, phone);
  await expect(page).not.toHaveURL(/\/login/);
  return page;
}

const menu = (page: Page) => page.getByRole("navigation", { name: en("oc.menu") });
const uniqueRoom = () => `E${Date.now() % 100000}`;

/** Adds a 1-bed ground-floor room on /owner/rooms and returns its label. */
async function addRoom(page: Page, rent = "9000"): Promise<string> {
  const label = uniqueRoom();
  // The seed owner runs several places (girls, boys, co-living): always work on the girls' hostel, so the
  // move-in below matches its policy whatever the console opened first.
  await openOwnerPage(page, "/owner/rooms", "Sri Sai Ladies Hostel");
  const form = page
    .locator("form")
    .filter({ has: page.getByRole("button", { name: en("oc.rooms.add") }) });
  await form.getByLabel(en("oc.rooms.label")).fill(label);
  await form.getByLabel(en("oc.rooms.sharing")).selectOption("1");
  await form.getByLabel(en("oc.rooms.rent")).fill(rent);
  await form.getByRole("button", { name: en("oc.rooms.add") }).click();
  await expect(page.getByRole("heading", { name: en("oc.room", { label }) })).toBeVisible();
  return label;
}

test("dashboard, bed map, compliance and reports load for the owner", async ({ browser }) => {
  const page = await personPage(browser, SEED_OWNER_PHONE);
  await page.goto(`${WEB_URL}/owner`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    /Good (morning|afternoon|evening)/,
  );
  for (const key of [
    "oc.nav.beds",
    "oc.nav.listing",
    "oc.nav.staffLogins",
    "oc.nav.reports",
  ] as const) {
    await expect(menu(page).getByRole("link", { name: en(key) })).toBeVisible();
  }
  await shot(page, "dashboard");

  await menu(page)
    .getByRole("link", { name: en("oc.nav.beds") })
    .click();
  await expect(page).toHaveURL(/\/owner\/beds/);
  await expect(page.getByRole("list", { name: en("oc.legend") })).toBeVisible();
  await shot(page, "bed-map");

  await menu(page)
    .getByRole("link", { name: en("oc.nav.compliance") })
    .click();
  await expect(page.getByRole("heading", { name: en("oc.comp.documents") })).toBeVisible();
  await expect(page.getByRole("link", { name: en("oc.export.register") })).toBeVisible();
  await shot(page, "compliance");

  await menu(page)
    .getByRole("link", { name: en("oc.nav.reports") })
    .click();
  await expect(page.getByRole("table", { name: en("oc.rep.monthly") })).toBeVisible();
  await shot(page, "reports");

  // The register PDF downloads with the owner's session (and is audit-logged by the API).
  await menu(page)
    .getByRole("link", { name: en("oc.nav.compliance") })
    .click();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("link", { name: en("oc.export.register") }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/\.pdf$/);
});

/** A stand-in for the photo of a signed consent form (any real JPEG: the API checks and re-encodes it). */
const formPhoto = () =>
  readFileSync(
    fileURLToPath(new URL("../../../docs/design/photos/building-windows.jpg", import.meta.url)),
  );

test("rooms, move-in with consent given on paper, then move-out with a deduction", async ({
  browser,
}) => {
  const page = await personPage(browser, SEED_OWNER_PHONE);
  const room = await addRoom(page);
  await shot(page, "rooms");

  // Move-in: SMS is off (no consent code), so the owner ticks "Consent given on paper" and uploads the signed form.
  await page.goto(`${WEB_URL}/owner/move-in`);
  const bedSelect = page.getByLabel(en("oc.mi.bed"));
  const option = bedSelect.locator("option", { hasText: en("oc.room", { label: `${room} A` }) });
  await bedSelect.selectOption((await option.getAttribute("value"))!);
  const resident = randomPhone();
  await page.getByLabel(en("login.phone")).fill(resident.slice(3));
  await expect(page.getByRole("button", { name: en("oc.mi.sendCode") })).toHaveCount(0);
  await expect(page.getByText(en("oc.mi.inviteNote"))).toBeVisible();
  await page.getByLabel(en("oc.mi.paper")).check();
  await page.getByLabel(en("oc.mi.paperPhoto")).setInputFiles({
    name: "signed-form.jpg",
    mimeType: "image/jpeg",
    buffer: formPhoto(),
  });
  await expect(page.getByText(`✓ ${en("oc.res.uploaded")}`)).toBeVisible();

  await page.getByLabel(en("oc.mi.name")).fill("E2E Sravani Reddy");
  await page.getByLabel(en("oc.mi.gender")).selectOption("female");
  await page.getByLabel(en("oc.mi.idMasked")).fill("XXXX-XXXX-4321");
  await page.getByLabel(en("oc.mi.address")).fill("4-12, Main Road, Guntur");
  await page.getByLabel(en("oc.mi.emergencyName")).fill("Lakshmi");
  await page.getByLabel(en("oc.mi.emergencyPhone")).fill("9000443210");
  // The deposit starts as the room's (one month's rent here), so "Deposit received now" never records ₹0.
  await expect(page.getByLabel(en("oc.mi.deposit"))).toHaveValue("9000");
  // No money is recorded unless the owner ticks "Deposit received now" (unticked by default).
  const depositNow = page.getByLabel(en("oc.mi.depositPaid"));
  await expect(depositNow).not.toBeChecked();
  await depositNow.check();
  await shot(page, "move-in");
  await page.getByRole("button", { name: en("oc.mi.submit") }).click();
  await expect(page).toHaveURL(/\/owner\/residents\?stay=/);
  const residentUrl = page.url();
  await expect(page.getByText(en("oc.res.logged"))).toBeVisible();
  await expect(page.getByText(`${en("id.aadhaar")} · XXXX-XXXX-4321`)).toBeVisible();
  await expect(page.getByText(/^Signed on paper, recorded on /)).toBeVisible();
  await expect(page.getByRole("link", { name: en("oc.res.viewForm") })).toBeVisible();

  // Move-out: a deduction with its reason, the rest refunded.
  await page.getByRole("link", { name: en("oc.action.moveOut") }).click();
  await expect(page).toHaveURL(/\/owner\/move-out\//);
  await page.getByRole("button", { name: en("oc.mo.addDeduction") }).click();
  await page.getByLabel(en("oc.mo.reason")).fill("Broken cupboard lock");
  await page.getByLabel(en("oc.mo.amount")).fill("500");
  await expect(page.getByText(en("oc.mo.balanced"))).toBeVisible();
  await shot(page, "move-out");
  await page.getByRole("button", { name: en("oc.mo.submit") }).click();
  await expect(page).toHaveURL(/\/owner\/beds\?moved_out=1/);

  // The resident's panel now shows the final settlement and its statement.
  await page.goto(residentUrl);
  const settlement = page.getByRole("region", { name: en("oc.set.title") });
  await expect(
    settlement.getByText(en("oc.set.deduction", { reason: "Broken cupboard lock" })),
  ).toBeVisible();
  await expect(settlement.getByText("− ₹500")).toBeVisible();
  await expect(settlement.getByText("₹8,500")).toBeVisible();
  await expect(settlement.getByText(en("oc.mo.balanced"))).toBeVisible();
  await shot(page, "settlement");
  const [statement] = await Promise.all([
    page.waitForEvent("download"),
    settlement.getByRole("link", { name: en("oc.set.pdfEn") }).click(),
  ]);
  expect(statement.suggestedFilename()).toMatch(/^settlement-MI-.*\.pdf$/);
});

test("move-in with no consent yet: the stay is made, consent pending on the list and panel (390, en and te)", async ({
  browser,
}) => {
  const page = await personPage(browser, SEED_OWNER_PHONE, { width: 390, height: 844 });
  const consentShot = (name: string) => screenshot(page, "consent", name, { fullPage: true });
  const room = await addRoom(page);
  await page.goto(`${WEB_URL}/owner/move-in`, { waitUntil: "networkidle" });
  const bedSelect = page.getByLabel(en("oc.mi.bed"));
  const option = bedSelect.locator("option", { hasText: en("oc.room", { label: `${room} A` }) });
  await bedSelect.selectOption((await option.getAttribute("value"))!);
  // SMS is off: no code step; the note says the invite link asks for consent.
  await expect(page.getByRole("button", { name: en("oc.mi.sendCode") })).toHaveCount(0);
  await expect(page.getByText(en("oc.mi.inviteNote"))).toBeVisible();
  await consentShot("390-en-move-in-invite-note");
  await page.getByLabel(en("oc.mi.paper")).check();
  await expect(page.getByLabel(en("oc.mi.paperPhoto"))).toBeVisible();
  await page.getByText(en("oc.mi.paper")).scrollIntoViewIfNeeded();
  await consentShot("390-en-move-in-paper");
  await page.getByLabel(en("oc.mi.paper")).uncheck();

  const resident = randomPhone();
  await page.getByLabel(en("login.phone")).fill(resident.slice(3));
  await page.getByLabel(en("oc.mi.name")).fill("E2E Pending Consent");
  await page.getByLabel(en("oc.mi.gender")).selectOption("female");
  await page.getByLabel(en("oc.mi.idMasked")).fill("XXXX-XXXX-8765");
  await page.getByLabel(en("oc.mi.address")).fill("2-7, Station Road, Tenali");
  await page.getByLabel(en("oc.mi.emergencyName")).fill("Padma");
  await page.getByLabel(en("oc.mi.emergencyPhone")).fill("9000448765");
  await page.getByRole("button", { name: en("oc.mi.submit") }).click();
  await expect(page).toHaveURL(/\/owner\/residents\?stay=/);
  const pending = page.getByTestId("consent-pending");
  await expect(pending).toContainText(en("oc.res.consentPendingPill"));
  await expect(page.getByTestId("invite-to-app")).toBeVisible();
  await pending.scrollIntoViewIfNeeded();
  await consentShot("390-en-resident-consent-pending");

  // Telugu: the same screens.
  await page.context().addCookies([{ name: "nivasgo-locale", value: "te", url: WEB_URL }]);
  await page.reload({ waitUntil: "networkidle" });
  await expect(page.getByTestId("consent-pending")).toContainText(
    t("te", "oc.res.consentPendingPill"),
  );
  await page.getByTestId("consent-pending").scrollIntoViewIfNeeded();
  await consentShot("390-te-resident-consent-pending");
  await page.goto(`${WEB_URL}/owner/move-in`, { waitUntil: "networkidle" });
  await expect(page.getByText(t("te", "oc.mi.inviteNote"))).toBeVisible();
  await consentShot("390-te-move-in-invite-note");
  await page.getByLabel(t("te", "oc.mi.paper")).check();
  await page.getByText(t("te", "oc.mi.paper")).scrollIntoViewIfNeeded();
  await consentShot("390-te-move-in-paper");
});

test("one tap says beds are up to date; the listing editor lists transit points to confirm or hide", async ({
  browser,
}) => {
  const page = await personPage(browser, SEED_OWNER_PHONE);
  await page.goto(`${WEB_URL}/owner`);
  // Today shows all properties; this check is about one (the first), so filter to it.
  await page.getByLabel(en("today.showProperties")).selectOption({ index: 1 });
  await page.waitForURL(/\/owner\?p=/);
  // Today's "Needs you now" asks once a day (Srini, 2026-12-07); the seed may have confirmed this property already
  // today, so tap it if it is there. Either way, once confirmed today it is off the list.
  const needs = page.getByRole("region", { name: en("nyn.title") });
  await expect(needs).toBeVisible();
  const confirm = needs.getByRole("button", { name: en("oc.bedsUpToDate") });
  if (await confirm.count()) {
    await expect(needs.getByText(/^Beds last confirmed on /)).toBeVisible();
    await confirm.click();
  }
  await expect(confirm).toHaveCount(0);
  await expect(needs.getByText(en("nyn.confirmBeds"))).toHaveCount(0);

  await page.goto(`${WEB_URL}/owner/listing`);
  const transit = page.getByRole("region", { name: en("oc.le.transit") });
  await expect(transit.getByText(en("oc.le.transitHelp"))).toBeVisible();
});

test("listing editor saves details and shows approved photos", async ({ browser }) => {
  const page = await personPage(browser, SEED_OWNER_PHONE);
  await page.goto(`${WEB_URL}/owner/listing`);
  const images = page.locator("main li img");
  await expect(images.first()).toBeVisible();
  await expect
    .poll(() =>
      images.first().evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth),
    )
    .toBeGreaterThan(0);
  await expect(page.getByRole("progressbar", { name: en("oc.le.quality") })).toBeVisible();

  const description = page.getByLabel(en("oc.le.description"));
  const text = `Clean rooms, home food and a quiet study hall. Updated ${Date.now() % 1000}.`;
  await description.fill(text);
  await page.getByRole("button", { name: en("oc.le.save") }).click();
  await expect(page.getByText(en("oc.le.saved"), { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel(en("oc.le.description"))).toHaveValue(text);
  await shot(page, "listing-editor");
});

test("team: the owner invites staff by name and mobile, sees only the last 4 digits, and revokes the link", async ({
  browser,
}) => {
  const page = await personPage(browser, SEED_OWNER_PHONE);
  // Team is now the Logins part of Staff & logins; the old address still lands there.
  await page.goto(`${WEB_URL}/owner/team`);
  await expect(page).toHaveURL(/\/owner\/staff/);
  const logins = page.locator("#logins");
  const phone = randomPhone();
  // A new warden or staff member joins with a one-time invite link (ADR 0036 §7), not by their typed mobile.
  await logins.getByLabel(en("invite.team.name"), { exact: true }).fill("Ramu E2E");
  await logins.getByLabel(en("login.phone")).fill(phone.slice(3));
  await logins.getByRole("radio", { name: new RegExp(en("role.staff")) }).check();
  await logins.getByTestId("team-invite").click();
  await expect(page.getByTestId("invite-sheet")).toBeVisible();
  await page.getByRole("button", { name: en("invite.done") }).click();
  const row = logins.getByTestId("team-invites").locator("li", { hasText: "Ramu E2E" });
  await expect(row).toContainText(en("oc.team.phoneEnds", { digits: phone.slice(-4) }));
  await expect(page.getByText(phone.slice(3))).toHaveCount(0); // never the full number
  await shot(page, "team");

  await row.getByRole("button", { name: en("invite.revoke") }).click();
  await expect(page.getByText(en("invite.revoked"))).toBeVisible();
  await expect(row).toHaveCount(0);
});

test("onboarding: a new person lists a PG, lands on rooms, and staff-only pages stay hidden", async ({
  browser,
}) => {
  const page = await personPage(browser, randomPhone(), { width: 360, height: 780 });
  await page.goto(`${WEB_URL}/owner`);
  await expect(page).toHaveURL(/\/list-your-pg/);
  await expect(page.getByRole("heading", { level: 1, name: en("ob.title") })).toBeVisible();
  await page.getByLabel(en("ob.yourName")).fill("E2E Ramesh Babu");
  await page.getByLabel(en("ob.business")).fill("Ramesh Hostels");
  await page.getByLabel(en("oc.le.name")).fill(`E2E Boys PG ${Date.now() % 10000}`);
  await page
    .locator("label", { hasText: new RegExp(`^${en("fact.for")}`) })
    .locator("select")
    .selectOption("boys");
  await page.getByLabel(en("oc.le.address")).fill("8-3-222, Street 4, Ameerpet");
  await page.getByLabel(en("ob.terms")).check();
  await shot(page, "onboarding-phone");
  await page.getByRole("button", { name: en("ob.submit") }).click();
  await expect(page).toHaveURL(/\/owner\/rooms/);
  await expect(page.getByText(en("oc.rooms.empty"))).toBeVisible();

  // No horizontal scroll at 360px.
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);

  // Free allows one property: "Add property" in the switcher shows the plan-limit prompt, not a form that fails.
  await page.getByLabel(en("oc.switchProperty")).selectOption("__add__");
  await expect(page).toHaveURL(/\/owner\/properties\/new/);
  await expect(
    page.getByRole("heading", { level: 1, name: en("oc.addProperty.title") }),
  ).toBeVisible();
  await expect(page.locator("main").getByRole("alert")).toContainText(
    en("plan.limit.reached", { what: en("plan.limit.name.properties"), limit: 1, current: 1 }),
  );
  await expect(page.getByRole("link", { name: en("plan.limit.seePlans") })).toBeVisible();
  await expect(page.getByLabel(en("oc.le.address"))).toHaveCount(0);
});

test("staff: managers-only pages, Requests included, send staff to the bed map", async ({
  browser,
}) => {
  // Seeded staff (Ramu, cleaner): first names on the bed map only, never requests or residents.
  const page = await personPage(browser, "+919000019992", { width: 390, height: 844 });
  for (const path of ["/owner/requests", "/owner/residents", "/owner/payments"]) {
    await page.goto(`${WEB_URL}${path}`);
    await expect(page).toHaveURL(/\/owner\/beds/);
  }
  await expect(page.getByRole("list", { name: en("oc.legend") })).toBeVisible();
});
