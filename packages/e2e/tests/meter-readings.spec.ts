import { expect, test, type Browser, type BrowserContext } from "@playwright/test";
import { WEB_URL, clearRateLimits, messageFromMailpit } from "../stack";
import { en, logIn, openOwnerPage, useEnglish } from "./helpers";

// Monthly meter readings (docs/adr/0038): the owner enters this month's reading for a resident of the metered
// co-living property "Orchid House" (Green Nest Living, demo owner +91 90000 10002), and the resident's Pending
// rent, and so the pay link, shows electricity as units x rate. Independent of run order and of the date: it picks
// a row that has a last reading and none for this month, and reads everything else from the screen.

const PG = "Orchid House";
const OWNER = "+919000010002";

const opened: BrowserContext[] = [];
test.afterEach(async () => {
  await Promise.all(opened.splice(0).map((c) => c.close()));
});

async function ownerPage(browser: Browser) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  opened.push(context);
  await useEnglish(context);
  const page = await context.newPage();
  clearRateLimits();
  await logIn(page, WEB_URL, OWNER);
  await expect(page).not.toHaveURL(/\/login/);
  return page;
}

test("owner enters a meter reading; the resident's pay link shows the electricity line", async ({
  browser,
}) => {
  const owner = await ownerPage(browser);
  await openOwnerPage(owner, "/owner/meter-readings", PG);
  await expect(
    owner.getByRole("heading", { level: 1, name: en("meter.list.title") }),
  ).toBeVisible();

  const rows = owner.getByTestId("meter-row");
  const row = rows
    .filter({ hasNot: owner.getByTestId("meter-recorded") })
    .filter({ hasText: /Last: / })
    .first();
  await expect(row).toBeVisible();
  const label = (await row.locator("b").first().innerText()).trim(); // "101 A · Priya"
  const [place = "", firstName = ""] = label.split(" · ");
  const last = Number(/Last: ([\d,]+)/.exec(await row.innerText())?.[1]?.replace(/,/g, ""));
  expect(last).toBeGreaterThan(0);

  await row.getByRole("textbox").fill(String(last + 50));
  await expect(row.getByText("50 units × ₹9 = ₹450")).toBeVisible();
  await owner.getByRole("button", { name: en("meter.list.saveAll") }).click();
  await expect(owner.getByRole("status").filter({ hasText: "Saved 1" })).toBeVisible();
  const done = owner.getByTestId("meter-row").filter({ hasText: label });
  await expect(done.getByTestId("meter-recorded")).toContainText(
    `Recorded: ${(last + 50).toLocaleString("en-IN")}`,
  );

  // Pending rent now includes it: the Payments board says so and the pay link lists the electricity line.
  await openOwnerPage(owner, "/owner/payments", PG);
  await owner.getByRole("button", { name: en("oc.pay.billRun") }).click();
  await expect(owner.getByRole("status")).toHaveText(
    / rent (added for \d+ residents?|already added)\./,
  );
  await owner.reload({ waitUntil: "networkidle" });
  const item = owner
    .locator("li", { hasText: `${place} · ` })
    .filter({ hasText: firstName })
    .first();
  await expect(item).toContainText("incl. electricity ₹450");
  const since = new Date();
  await item.getByRole("button", { name: en("oc.pay.sendLink") }).click();
  await expect(owner.getByText(/Pay link sent to .+ by SMS\/WhatsApp\./)).toBeVisible();

  const text = await messageFromMailpit("rent.payment_link to", since);
  const url = /https?:\/\/\S+\/pay\/[A-Za-z0-9_-]{16,64}/.exec(text)?.[0];
  expect(url, "pay link in the message").toBeTruthy();

  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  opened.push(context);
  await useEnglish(context);
  const resident = await context.newPage();
  await resident.goto(`${WEB_URL}${new URL(url!).pathname}`);
  const parts = resident.getByTestId("pay-parts");
  await expect(parts).toContainText(/Rent ₹[\d,]+/);
  const month = new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    month: "long",
  }).format(new Date());
  await expect(parts).toContainText(`Electricity for ${month}: 50 units × ₹9`);
  await expect(parts).toContainText("₹450");
});
