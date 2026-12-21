import { expect, test, type Browser, type BrowserContext } from "@playwright/test";
import { WEB_URL, clearRateLimits, compose, messageFromMailpit } from "../stack";
import { en, logIn, openOwnerPage, useEnglish } from "./helpers";

// Meter readings (docs/adr/0038): one meter per ROOM, split among its residents by days present. The owner enters a
// reading on a room row of the metered co-living property "Orchid House" (Green Nest Living, demo owner
// +91 90000 10002), sees units x rate and the split note, gets the "much higher than usual" warning for an absurd
// value (and does not save it), then saves; a resident of that room has a pay link with the shared electricity line.
// Independent of run order and of the date: the stack's test clock moves to the 2nd of next month, where every
// seeded room meter has a last reading, a usual figure (last month's period) and nothing yet for the new month.

const PG = "Orchid House";
const OWNER = "+919000010002";

const testClock = (...args: string[]) =>
  compose("api", "python", "-m", "jobs.test_clock", ...args).trim();

/** The 2nd of next month in India time, and how many days from now that is. */
function nextMonthSecond(): { days: number; monthName: string } {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
  const [y = 0, m = 1, d = 1] = today.split("-").map(Number);
  const target = Date.UTC(y, m, 2); // month is 1-based here, so this is the 2nd of next month
  const days = Math.round((target - Date.UTC(y, m - 1, d)) / 86_400_000);
  const monthName = new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", month: "long" }).format(
    new Date(target),
  );
  return { days, monthName };
}

const opened: BrowserContext[] = [];
test.afterEach(async () => {
  await Promise.all(opened.splice(0).map((c) => c.close()));
});
test.afterAll(() => {
  testClock("reset");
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

test("owner enters a room meter reading, warned about an absurd one; the resident's pay link shows the shared line", async ({
  browser,
}) => {
  const { days, monthName } = nextMonthSecond();
  testClock("reset");
  testClock("advance", String(days));

  const owner = await ownerPage(browser);
  await openOwnerPage(owner, "/owner/meter-readings", PG);
  await expect(
    owner.getByRole("heading", { level: 1, name: en("meter.list.title") }),
  ).toBeVisible();

  const row = owner
    .locator('[data-testid="meter-row"][data-kind="room"]')
    .filter({ hasText: /Last: / })
    .first();
  await expect(row).toBeVisible();
  const label = (await row.locator("b").first().innerText()).trim(); // "Room 101 · Priya, Sana"
  const [place = "", names = ""] = label.split(" · ");
  const room = place.replace(/^Room /, "");
  const firstName = names.split(", ")[0] ?? "";
  const last = Number(/Last: ([\d,]+)/.exec(await row.innerText())?.[1]?.replace(/,/g, ""));
  expect(last).toBeGreaterThan(0);

  // An absurd reading is warned about, with the usual figure, and is not saved.
  await row.getByRole("textbox").fill(String(last + 90_000));
  await expect(row.getByTestId("meter-unusual")).toContainText(
    "Much higher than usual (usually about",
  );
  await expect(row.getByTestId("meter-unusual")).toContainText("Check the reading before saving.");

  // A sensible one: units x rate, split among the room's residents, no warning.
  await row.getByRole("textbox").fill(String(last + 50));
  await expect(row.getByText("50 units × ₹9 = ₹450")).toBeVisible();
  await expect(row.getByText(en("meter.list.split"))).toBeVisible();
  await expect(row.getByTestId("meter-unusual")).toHaveCount(0);
  await owner.getByRole("button", { name: en("meter.list.saveAll") }).click();
  await expect(owner.getByRole("status").filter({ hasText: "Saved 1" })).toBeVisible();
  const done = owner.getByTestId("meter-row").filter({ hasText: label });
  await expect(done.getByTestId("meter-recorded")).toContainText(
    `Recorded: ${(last + 50).toLocaleString("en-IN")} · ₹450`,
  );
  await expect(done).toContainText(en("meter.list.split"));

  // Pending rent now includes the resident's share: the Payments board says so and the pay link lists the line.
  await openOwnerPage(owner, "/owner/payments", PG);
  await owner.getByRole("button", { name: en("oc.pay.billRun") }).click();
  await expect(owner.getByRole("status")).toHaveText(
    / rent (added for \d+ residents?|already added)\./,
  );
  await owner.reload({ waitUntil: "networkidle" });
  const item = owner
    .locator("li", { hasText: `Room ${room} ` })
    .filter({ hasText: firstName })
    .first();
  await expect(item).toContainText(/incl\. electricity ₹[\d,]+/);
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
  await expect(parts).toContainText(
    new RegExp(
      `Electricity for ${monthName}, room meter: 50 units × ₹9 = ₹450, your \\d+ of \\d+ days`,
    ),
  );
});
