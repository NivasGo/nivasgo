import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { SEED_OWNER_PHONE, WEB_URL, clearRateLimits, compose, randomPhone } from "../stack";
import { en, expectNoRawIds, logIn, openOwnerPage, screenshot, useEnglish } from "./helpers";

// Invite links (Srini's spec, 17 Dec 2026; docs/adr/0036 §7-8): the owner taps "Invite to app" on a resident, gets a
// one-time link + QR and a wa.me share; the resident opens the link, signs up, accepts, and sees their stay. The team
// page shows a warden invited by name + mobile as "Waiting to join". Screens at 390 in English and Telugu.

const PG = "Sri Sai Ladies Hostel";
const PHONE = { width: 390, height: 844 };
const PASSWORD = "monsoon kite garden 42";
const LINK = /https?:\/\/[^\s]+\/i\/[A-Za-z0-9_-]{32,64}/;

const sql = (q: string) =>
  compose("db", "psql", "-U", "postgres", "-d", "nivasgo", "-qtAc", q).trim();
const shot = (page: Page, name: string) =>
  screenshot(page, "invite-links", name, { fullPage: true });

const opened: BrowserContext[] = [];
test.afterEach(async () => {
  await Promise.all(opened.splice(0).map((c) => c.close()));
});

async function newPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ viewport: PHONE });
  opened.push(context);
  await useEnglish(context);
  return context.newPage();
}

async function telugu(page: Page): Promise<void> {
  await page.context().addCookies([{ name: "nivasgo-locale", value: "te", url: WEB_URL }]);
}

/** The link inside the sheet's WhatsApp share (the same one the QR and Copy carry). */
async function linkFromSheet(page: Page): Promise<string> {
  const href = await page.getByTestId("invite-whatsapp").getAttribute("href");
  expect(href).toMatch(/^https:\/\/wa\.me\/\?text=/);
  const text = decodeURIComponent(new URL(href!).searchParams.get("text") ?? "");
  const url = text.match(LINK)?.[0];
  expect(url, "the share text carries the link").toBeTruthy();
  return new URL(url!).pathname; // /i/<token>
}

test("owner invites a resident; the resident signs up from the link and sees their stay", async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const stay = sql(`SELECT s.id FROM stays s JOIN residents res ON res.id = s.resident_id
                    JOIN beds b ON b.id = s.bed_id JOIN rooms r ON r.id = b.room_id
                    JOIN properties p ON p.id = r.property_id
                    WHERE p.name = '${PG}' AND s.move_out_date IS NULL AND res.user_id IS NULL
                    ORDER BY res.full_name LIMIT 1`);
  expect(stay).toMatch(/^[0-9a-f-]{36}$/);
  // Moved in without a code or a paper form (SMS is off): consent pending, so the link asks for it (migration 084).
  sql(`UPDATE residents SET consent_method = 'pending', consent_version = NULL, consent_at = NULL,
         consent_challenge_id = NULL, consent_upload_id = NULL
       WHERE id = (SELECT resident_id FROM stays WHERE id = '${stay}')`);

  // 1. The owner: resident panel -> Invite to app -> the sheet (QR, Copy, Share on WhatsApp, valid till, Revoke).
  const owner = await newPage(browser);
  clearRateLimits();
  await logIn(owner, WEB_URL, SEED_OWNER_PHONE);
  await openOwnerPage(owner, "/owner/residents", PG);
  await owner.goto(`${WEB_URL}/owner/residents?stay=${stay}`, { waitUntil: "networkidle" });
  await owner.getByTestId("invite-to-app").click();
  const sheet = owner.getByTestId("invite-sheet");
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole("img", { name: en("invite.qrAlt") })).toBeVisible();
  await expect(sheet.getByTestId("invite-valid-till")).toBeVisible();
  await shot(owner, "390-en-invite-sheet");
  await linkFromSheet(owner);
  // Telugu: a new link replaces the first (the first stops working).
  await telugu(owner);
  await owner.reload({ waitUntil: "networkidle" });
  await owner.getByTestId("invite-to-app").click();
  await expect(owner.getByTestId("invite-sheet")).toBeVisible();
  await shot(owner, "390-te-invite-sheet");
  const path = await linkFromSheet(owner);
  await owner.keyboard.press("Escape");

  // 2. Team: a warden added by name + mobile is "Waiting to join" (Invited) until they accept.
  await owner.context().addCookies([{ name: "nivasgo-locale", value: "en", url: WEB_URL }]);
  await owner.goto(`${WEB_URL}/owner/staff#logins`, { waitUntil: "networkidle" });
  const add = owner.locator("form").filter({ has: owner.getByTestId("team-invite") });
  await add.getByLabel(en("invite.team.name"), { exact: true }).fill("Swathi Warden");
  await add.getByLabel(en("login.phone")).fill(randomPhone().slice(3));
  await add.getByLabel(en("role.warden")).check();
  await owner.getByTestId("team-invite").click();
  await expect(owner.getByTestId("invite-sheet")).toBeVisible();
  await owner.getByRole("button", { name: en("invite.done") }).click();
  const waiting = owner.getByTestId("team-invites");
  await expect(waiting).toContainText("Swathi Warden");
  await waiting.scrollIntoViewIfNeeded();
  await shot(owner, "390-en-team-invited");
  await expectNoRawIds(owner, "team page");
  await telugu(owner);
  await owner.reload({ waitUntil: "networkidle" });
  await owner.getByTestId("team-invites").scrollIntoViewIfNeeded();
  await shot(owner, "390-te-team-invited");

  // 3. The resident opens the link signed out: the property's public name, the privacy notice summary, Sign up / Log in.
  const tenant = await newPage(browser);
  await tenant.goto(`${WEB_URL}${path}`, { waitUntil: "networkidle" });
  await expect(tenant.getByText(PG).first()).toBeVisible();
  await expect(tenant.getByTestId("invite-notice")).toContainText(en("invite.page.noticeTitle"));
  await expect(tenant.getByTestId("invite-signup")).toBeVisible();
  await shot(tenant, "390-en-invite-landing");
  await expectNoRawIds(tenant, "invite page");
  await telugu(tenant);
  await tenant.reload({ waitUntil: "networkidle" });
  await shot(tenant, "390-te-invite-landing");
  await tenant.context().addCookies([{ name: "nivasgo-locale", value: "en", url: WEB_URL }]);
  await tenant.reload({ waitUntil: "networkidle" });

  // 4. Sign up by email (name, email, mobile as a contact, password; docs/adr/0036), signed in at once, "Continue"
  // comes back to the link, Accept.
  await tenant.getByTestId("invite-signup").click();
  await expect(tenant).toHaveURL(/\/signup\?next=%2Fi%2F/);
  const phone = randomPhone();
  await tenant.getByRole("button", { name: en("auth.choose.tenant") }).click();
  await tenant.getByLabel(en("signup.name")).fill("Divya Resident");
  await tenant.getByLabel(en("auth.emailLabel")).fill(`e2e-invite-${Date.now()}@example.com`);
  await tenant.getByLabel(en("login.phone")).fill(phone.slice(3));
  await tenant.getByLabel(en("password"), { exact: true }).fill(PASSWORD);
  await tenant.getByLabel(en("login.acceptTerms")).check();
  await tenant.getByRole("button", { name: en("signup.create") }).click();
  await expect(tenant.getByRole("heading", { name: en("signup.checkEmail") })).toBeVisible();
  await tenant.getByRole("button", { name: en("signup.continue") }).click();
  await expect(tenant).toHaveURL(new RegExp(`${path}$`));
  await tenant.waitForLoadState("networkidle");
  // An explicit "I agree" to the privacy notice before the stay is linked.
  await expect(tenant.getByTestId("invite-accept")).toBeDisabled();
  await tenant.getByTestId("invite-agree").check();
  await shot(tenant, "390-en-invite-agree");
  await tenant.getByTestId("invite-accept").click();
  const done = tenant.getByTestId("invite-done");
  await expect(done).toContainText(en("invite.page.doneTitle"));
  await expect(done).toContainText(PG);
  await shot(tenant, "390-en-invite-done");

  // 5. Their stay is theirs now (by the invite, not by a typed mobile): complaints go to this property.
  await done.getByRole("link", { name: en("invite.page.openStay") }).click();
  await expect(tenant).toHaveURL(/\/complaints/);
  await expect(tenant.locator("main")).toContainText(PG);
  // The link is single use.
  await tenant.goto(`${WEB_URL}${path}`, { waitUntil: "networkidle" });
  await expect(tenant.getByTestId("invite-gone")).toBeVisible();
  expect(sql(`SELECT count(*) FROM audit_log WHERE action = 'invite.accept'`)).toBe("1");
  expect(
    sql(`SELECT consent_method || ' ' || (consent_at IS NOT NULL) FROM residents
         WHERE id = (SELECT resident_id FROM stays WHERE id = '${stay}')`),
  ).toBe("invite_link true");
});
