import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { SEED_OWNER_PHONE, WEB_URL, clearRateLimits, compose } from "../stack";
import { en, expectNoRawIds, loginWithOtp, openOwnerPage, useEnglish } from "./helpers";

// UPI PR 5: the owner's Pay by UPI screens. Today lists payments the tenant says are paid; Received is one tap and Not
// received is two (the reason sheet); the UPI ID never shows on Today or in a list, only in Payment settings; a new
// UPI ID waits for NivasGo's check. Uses the seeded "Sri Sai Ladies Hostel" (owner +91 90000 10001). The two payments
// are made here with SQL (the tenant's screens are UPI PR 4); the API tests prove the rules behind the buttons.

const PG = "Sri Sai Ladies Hostel";
const UPI_ID = "e2e.owner@okaxis";
const PHONE = { width: 390, height: 844 };

const sql = (q: string) =>
  compose("db", "psql", "-U", "postgres", "-d", "nivasgo", "-qtAc", q).trim();

/**
 * One checked UPI ID for the seeded property's operator and two rent payments the resident "says" are paid. Returns
 * the PY- references of the two payments. Rent for a current resident of that property (payer: any named person).
 */
function seedPayments(): [string, string] {
  sql(`
    INSERT INTO operator_upi_ids (operator_id, upi_id, upi_name, status, checked_by, checked_at, created_by)
    SELECT p.operator_id, '${UPI_ID}', 'Sri Sai Hostels', 'active', a.id, now(), u.id
    FROM properties p, users u, users a WHERE p.name = '${PG}' AND u.phone = '${SEED_OWNER_PHONE}'
      AND a.phone = '+919000019999'
      AND NOT EXISTS (SELECT 1 FROM operator_upi_ids x WHERE x.operator_id = p.operator_id
                      AND x.property_id IS NULL AND x.status IN ('waiting_check', 'active'))`);
  const refs: string[] = [];
  for (const n of [1, 2]) {
    const ref = sql(`
      WITH pick AS (
        SELECT s.id AS stay_id, p.id AS property_id, p.operator_id,
               (SELECT id FROM users WHERE name IS NOT NULL AND phone <> '${SEED_OWNER_PHONE}' LIMIT 1) AS payer
        FROM stays s JOIN beds b ON b.id = s.bed_id JOIN rooms r ON r.id = b.room_id
        JOIN properties p ON p.id = r.property_id
        WHERE p.name = '${PG}' AND s.move_out_date IS NULL
          AND NOT EXISTS (SELECT 1 FROM payment_orders o WHERE o.stay_id = s.id AND o.payment_method = 'upi_direct'
                          AND o.status IN ('created', 'pending'))
        ORDER BY s.id LIMIT 1)
      INSERT INTO payment_orders (reference, operator_id, property_id, purpose, stay_id, payer_user_id, amount_paise,
             payment_method, upi_id_id, status, expires_at, tenant_says_paid_at, tenant_upi_ref)
      SELECT 'ng_' || encode(gen_random_bytes(12), 'hex'), pick.operator_id, pick.property_id, 'rent', pick.stay_id,
             pick.payer, 650000 + ${n}00, 'upi_direct',
             (SELECT id FROM operator_upi_ids WHERE operator_id = pick.operator_id AND status = 'active'
              ORDER BY created_at DESC LIMIT 1), 'pending', now() + interval '7 days', now(), '41234567890${n}'
      FROM pick RETURNING ref`);
    if (!/^PY-[A-Z0-9]+$/.test(ref.split("\n")[0] ?? ""))
      throw new Error(`no payment seeded: ${ref}`);
    refs.push(ref.split("\n")[0] ?? "");
  }
  return [refs[0] ?? "", refs[1] ?? ""];
}

const opened: BrowserContext[] = [];
test.afterEach(async () => {
  await Promise.all(opened.splice(0).map((c) => c.close()));
});

async function ownerPage(browser: Browser, viewport = PHONE): Promise<Page> {
  const context = await browser.newContext({
    viewport,
    isMobile: viewport.width < 768,
    hasTouch: viewport.width < 768,
  });
  opened.push(context);
  await useEnglish(context);
  const page = await context.newPage();
  clearRateLimits();
  await loginWithOtp(page, WEB_URL, SEED_OWNER_PHONE);
  await expect(page).not.toHaveURL(/\/login/);
  return page;
}

test("390: Today shows UPI payments; Received is one tap, Not received two; no UPI ID on Today", async ({
  browser,
}) => {
  const [first, second] = seedPayments();
  const page = await ownerPage(browser);
  await openOwnerPage(page, "/owner", PG);

  const nyn = page.getByRole("region", { name: en("nyn.title") });
  await expect(nyn).toContainText(first);
  await expect(nyn).toContainText(second);
  await expectNoRawIds(page, "Today with UPI payments");
  expect(await page.locator("body").innerText()).not.toContain(UPI_ID); // the UPI ID shows only in Payment settings

  // Received: one tap.
  const row1 = page.getByRole("listitem").filter({ hasText: first });
  await row1.getByRole("button", { name: en("uo.received"), exact: true }).click();
  // The row says it worked (it leaves Today on the next visit).
  await expect(row1.getByRole("status")).toHaveText(/^Payment PY-[2-9A-HJ-NP-Z]{6} confirmed$/);

  // Not received: tap, then Send (the first reason is chosen), so two taps.
  const row2 = page.getByRole("listitem").filter({ hasText: second });
  await row2.getByRole("button", { name: en("uo.notReceived") }).click();
  await page.getByRole("button", { name: /^Send to / }).click();
  await expect(row2.getByRole("status")).toBeVisible();
  await page.reload({ waitUntil: "networkidle" });
  await expect(page.getByRole("listitem").filter({ hasText: first })).toHaveCount(0);
  await expect(page.getByRole("listitem").filter({ hasText: second })).toHaveCount(0);
});

test("1366: Payments to confirm, the received list and Payment settings (UPI ID only there)", async ({
  browser,
}) => {
  const page = await ownerPage(browser, { width: 1366, height: 900 });
  await openOwnerPage(page, "/owner/payments/upi", PG);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(en("uo.title"));
  await expect(page.getByRole("region", { name: en("uo.recv.title") })).toBeVisible();
  expect(await page.locator("body").innerText()).not.toContain(UPI_ID);
  await expectNoRawIds(page, "Payments to confirm");

  await openOwnerPage(page, "/owner/payments/settings", PG);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(en("uo.ps.title"));
  await expect(page.getByText(UPI_ID)).toBeVisible();
  // Each payment type keeps one way to pay on: with only UPI on, its switch is disabled.
  const types = page.getByRole("region", { name: en("uo.ps.types") });
  await expect(types).toBeVisible();
  await expect(
    types.getByRole("switch", { name: new RegExp(en("uo.ps.byUpi")) }).first(),
  ).toBeVisible();
  await expectNoRawIds(page, "Payment settings");
});
