import { expect, test } from "@playwright/test";
import { WEB_URL, codeFromMailpit, compose, randomPhone } from "../stack";
import { en, useEnglish } from "./helpers";

// Section 3b: Contact us. The form creates a support ticket, shows its number, and queues the
// acknowledgement (email) with that number. The grievance form makes a "grievance" ticket. Anonymous forms
// pass Cloudflare Turnstile (its always-pass test key in CI; Send waits for the token). An anonymous ticket with
// only a mobile number sends no SMS. The owner-app waitlist is double opt-in.

test.beforeEach(async ({ context }) => {
  await useEnglish(context);
});

const sql = (q: string) =>
  compose("db", "psql", "-U", "postgres", "-d", "nivasgo", "-qtAc", q).trim();

test("write to us: a ticket is created and the acknowledgement is queued", async ({ page }) => {
  const email = `contact-${Date.now()}@example.com`;
  await page.goto(`${WEB_URL}/contact`);
  await expect(page.getByRole("heading", { level: 1, name: en("contact.title") })).toBeVisible();
  await expect(page.getByText(en("contact.call.soon"))).toBeVisible(); // no support number configured
  await page.getByLabel(en("contact.name")).fill("Priya Reddy");
  await page.getByLabel(en("contact.contact")).fill(email);
  await page.getByLabel(en("contact.topic")).selectOption("payment");
  await page
    .getByLabel(en("contact.message"))
    .fill("My booking amount payment shows pending since morning.");
  await page.getByRole("button", { name: en("contact.send") }).click();
  const status = page.getByRole("status");
  await expect(status).toContainText(/NG-[0-9A-Z]{6}/);
  const ref = (await status.innerText()).match(/NG-[0-9A-Z]{6}/)![0];

  expect(sql(`SELECT topic FROM support_tickets WHERE ref = '${ref}'`)).toBe("payment");
  expect(
    sql(
      `SELECT count(*) FROM notifications_outbox WHERE event_key = 'support.ack' AND to_address = '${email}'`,
    ),
  ).toBe("1");
});

test("a bad contact is explained, not sent", async ({ page }) => {
  await page.goto(`${WEB_URL}/contact`);
  await page.getByLabel(en("contact.name")).fill("Ravi");
  await page.getByLabel(en("contact.contact")).fill("12345");
  await page.getByLabel(en("contact.message")).fill("Testing the contact form validation here.");
  await page.getByRole("button", { name: en("contact.send") }).click();
  await expect(page.locator("form").getByRole("alert")).toHaveText(en("contact.contactInvalid"));
});

test("the grievance form makes a grievance ticket", async ({ page }) => {
  const email = `grievance-${Date.now()}@example.com`;
  await page.goto(`${WEB_URL}/legal/grievance`);
  const form = page.locator("#complaint");
  await form.getByLabel(en("contact.name")).fill("Lakshmi");
  await form.getByLabel(en("contact.contact")).fill(email);
  await form
    .getByLabel(en("contact.message"))
    .fill("My deposit deduction had no reason given at move-out.");
  await form.getByRole("button", { name: en("contact.send") }).click();
  await expect(form.getByRole("status")).toContainText(/NG-[0-9A-Z]{6}/);
  expect(sql(`SELECT topic FROM support_tickets WHERE email = '${email}'`)).toBe("grievance");
});

test("a ticket with only a mobile number sends no SMS; the number is shown on screen", async ({
  page,
}) => {
  const phone = randomPhone();
  await page.goto(`${WEB_URL}/contact`);
  await page.getByLabel(en("contact.name")).fill("Ravi Kumar");
  await page.getByLabel(en("contact.contact")).fill(phone.replace(/^\+91/, ""));
  await page
    .getByLabel(en("contact.message"))
    .fill("The listing photos do not match the rooms I saw on the visit.");
  await page.getByRole("button", { name: en("contact.send") }).click();
  const status = page.getByRole("status");
  await expect(status).toContainText(/NG-[0-9A-Z]{6}/);
  await expect(status).toContainText("Please note it down");
  expect(
    sql(
      `SELECT count(*) FROM notifications_outbox WHERE event_key = 'support.ack' AND to_address = '${phone}'`,
    ),
  ).toBe("0");
});

test("the owner-app waitlist is confirmed with the SMS code", async ({ page }) => {
  const phone = randomPhone();
  await page.goto(`${WEB_URL}/app`);
  const since = new Date();
  await page.getByLabel(en("contact.contact")).fill(phone.replace(/^\+91/, ""));
  await page.getByRole("button", { name: en("app.notify.cta") }).click();
  const code = await codeFromMailpit("app_waitlist.code", phone, since);
  expect(sql(`SELECT confirmed_at IS NULL FROM app_waitlist WHERE phone = '${phone}'`)).toBe("t");
  await page.getByLabel(en("app.notify.code")).fill(code);
  await page.getByRole("button", { name: en("app.notify.confirm") }).click();
  await expect(page.getByRole("status")).toHaveText(en("app.notify.done"));
  expect(sql(`SELECT confirmed_at IS NOT NULL FROM app_waitlist WHERE phone = '${phone}'`)).toBe(
    "t",
  );
});
