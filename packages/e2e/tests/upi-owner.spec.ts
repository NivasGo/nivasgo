import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { SEED_OWNER_PHONE, WEB_URL, clearRateLimits, compose } from "../stack";
import { en, expectNoRawIds, loginWithOtp, openOwnerPage, useEnglish } from "./helpers";
import { acceptedBooking, api, newestOrder, ownerReceived, tenantCancels } from "./upi-helpers";

// UPI PR 5: the owner's Pay by UPI screens. Today lists payments the tenant says are paid; Received is one tap and Not
// received is two (the reason sheet); the UPI ID never shows on Today or in a list, only in Payment settings; a new
// UPI ID waits for NivasGo's check. Uses the seeded "Sri Sai Ladies Hostel" (owner +91 90000 10001). The two payments
// are made here with SQL (the tenant's screens are UPI PR 4); the API tests prove the rules behind the buttons.

const PG = "Sri Sai Ladies Hostel";
const UPI_ID = "e2e.owner@okaxis"; // used only when the seed gave the operator none

/** The operator's active UPI ID (the seed's fictional one, or the one this spec added). */
const activeUpiId = () =>
  sql(`SELECT u.upi_id FROM operator_upi_ids u JOIN properties p ON p.operator_id = u.operator_id
       WHERE p.name = '${PG}' AND u.property_id IS NULL AND u.status = 'active' LIMIT 1`);
const PHONE = { width: 390, height: 844 };

const sql = (q: string) =>
  compose("db", "psql", "-U", "postgres", "-d", "nivasgo", "-qtAc", q).trim();

type Seeded = { ref: string; id: string; payer: string };

/**
 * One checked UPI ID for the seeded property's operator and two rent payments "said" to be paid, for two current
 * residents of that property, each from a different payer (any two named people). Returns them in order.
 */
function seedPayments(): [Seeded, Seeded] {
  sql(`
    INSERT INTO operator_upi_ids (operator_id, upi_id, upi_name, status, checked_by, checked_at, created_by)
    SELECT p.operator_id, '${UPI_ID}', 'Sri Sai Hostels', 'active', a.id, now(), u.id
    FROM properties p, users u, users a WHERE p.name = '${PG}' AND u.phone = '${SEED_OWNER_PHONE}'
      AND a.phone = '+919000019999'
      AND NOT EXISTS (SELECT 1 FROM operator_upi_ids x WHERE x.operator_id = p.operator_id
                      AND x.property_id IS NULL AND x.status IN ('waiting_check', 'active'))`);
  const made: Seeded[] = [];
  for (const n of [1, 2]) {
    const ref = sql(`
      WITH pick AS (
        SELECT s.id AS stay_id, p.id AS property_id, p.operator_id,
               (SELECT id FROM users WHERE name IS NOT NULL AND phone <> '${SEED_OWNER_PHONE}'
                ORDER BY phone LIMIT 1 OFFSET ${n - 1}) AS payer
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
      FROM pick RETURNING ref, id, payer_user_id`);
    const [r = "", id = "", payer = ""] = (ref.split("\n")[0] ?? "").split("|");
    if (!/^PY-[A-Z0-9]+$/.test(r)) throw new Error(`no payment seeded: ${ref}`);
    made.push({ ref: r, id, payer });
  }
  const [first, second] = made;
  if (!first || !second || first.payer === second.payer) throw new Error("two payers needed");
  return [first, second];
}

const status = (p: Seeded) => sql(`SELECT status FROM payment_orders WHERE id = '${p.id}'`);
/** Who was told this payment was not received (one row per channel), and whether it got a receipt. */
const toldNotReceived = (p: Seeded) =>
  sql(`SELECT DISTINCT recipient_user_id FROM notifications_outbox
       WHERE event_key = 'upi.not_received' AND variables->>'ref' = '${p.ref}'`);
const receipts = (p: Seeded) =>
  sql(`SELECT count(*) FROM notifications_outbox WHERE dedupe_key = 'receipt:${p.id}'`);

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

test("390: Today shows UPI payments; Not received on the second changes only the second and tells its payer", async ({
  browser,
}) => {
  const [first, second] = seedPayments();
  const page = await ownerPage(browser);
  await openOwnerPage(page, "/owner", PG);

  const nyn = page.getByRole("region", { name: en("nyn.title") });
  await expect(nyn).toContainText(first.ref);
  await expect(nyn).toContainText(second.ref);
  await expectNoRawIds(page, "Today with UPI payments");
  // The UPI ID shows only in Payment settings.
  expect(await page.locator("body").innerText()).not.toContain(activeUpiId());

  // Not received: tap, then Send (the first ready reason is chosen), so two taps. The sheet names the payment.
  const row2 = page.getByRole("listitem").filter({ hasText: second.ref });
  await row2.getByRole("button", { name: en("uo.notReceived") }).click();
  const who = row2.getByTestId("upi-nr-payment");
  await expect(who).toContainText(second.ref);
  await expect(who).toContainText("₹6,502");
  await expect(who).not.toContainText(first.ref);
  await row2.getByRole("button", { name: /^Send to / }).click();
  await expect(row2.getByRole("status")).toBeVisible();

  // Only the second changed (a ready reason, stored as its code); only its payer was told.
  expect(status(second)).toBe("failed");
  expect(status(first)).toBe("pending");
  expect(sql(`SELECT not_received_reason_code FROM payment_orders WHERE id = '${second.id}'`)).toBe(
    "not_in_account",
  );
  expect(toldNotReceived(second)).toBe(second.payer);
  expect(toldNotReceived(first)).toBe("");

  await page.reload({ waitUntil: "networkidle" });
  await expect(page.getByRole("listitem").filter({ hasText: second.ref })).toHaveCount(0);
  await expect(page.getByRole("listitem").filter({ hasText: first.ref })).toHaveCount(1);
});

test("390: Received on the second of two is one tap and confirms only the second", async ({
  browser,
}) => {
  const [first, second] = seedPayments();
  const page = await ownerPage(browser);
  await openOwnerPage(page, "/owner", PG);

  const row2 = page.getByRole("listitem").filter({ hasText: second.ref });
  await row2.getByRole("button", { name: en("uo.received"), exact: true }).click();
  await expect(row2.getByRole("status")).toHaveText(`Payment ${second.ref} confirmed`);

  // Only the second is paid and gets a receipt; the first still waits, untouched.
  expect(status(second)).toBe("paid");
  expect(status(first)).toBe("pending");
  expect(Number(receipts(second))).toBeGreaterThan(0);
  expect(receipts(first)).toBe("0");
  expect(toldNotReceived(first)).toBe("");
});

test("390: a UPI refund due is on Today until recorded: Record a refund, then Record refund (2 taps)", async ({
  browser,
}) => {
  // A paid UPI booking amount, then the tenant cancels: the owner owes the refund.
  const s = await acceptedBooking("Anjali");
  await api("POST", `/v1/bookings/${s.bookingId}/pay-by-upi`, s.tenant);
  const order = await newestOrder(s);
  await api("POST", "/v1/upi-payments/i-have-paid", s.tenant, { payment_id: order.id });
  await ownerReceived(s, order.id);
  await tenantCancels(s, "Moving to another city");

  const page = await ownerPage(browser);
  await openOwnerPage(page, "/owner", s.property);
  const row = page.getByRole("listitem").filter({ hasText: order.ref });
  const first = s.name.split(" ")[0] ?? "";
  await expect(row).toContainText(`Refund due: ${"₹"}`);
  await expect(row).toContainText(first);
  await expectNoRawIds(page, "Today with a refund due");

  // Tap 1 opens the sheet with the ready reason chosen (the booking was cancelled); tap 2 records it.
  await row.getByRole("button", { name: en("uo.refund.button") }).click();
  await expect(
    row.getByRole("button", { name: en("uo.refund.why.booking_cancelled") }),
  ).toHaveAttribute("aria-pressed", "true");
  await row.getByRole("button", { name: en("uo.refund.save") }).click();
  await expect(row.getByRole("status")).toContainText("RF-");
  expect(
    sql(`SELECT f.reason_code FROM refunds f JOIN payment_orders o ON o.id = f.payment_order_id
         WHERE o.ref = '${order.ref}'`),
  ).toBe("booking_cancelled");
  await page.reload({ waitUntil: "networkidle" });
  await expect(page.getByRole("listitem").filter({ hasText: order.ref })).toHaveCount(0);
});

test("1366: Payments to confirm, the received list and Payment settings (UPI ID only there)", async ({
  browser,
}) => {
  const page = await ownerPage(browser, { width: 1366, height: 900 });
  await openOwnerPage(page, "/owner/payments/upi", PG);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(en("uo.title"));
  await expect(page.getByRole("region", { name: en("uo.recv.title") })).toBeVisible();
  const upiId = activeUpiId();
  expect(upiId).toMatch(/@/);
  expect(await page.locator("body").innerText()).not.toContain(upiId);
  await expectNoRawIds(page, "Payments to confirm");

  await openOwnerPage(page, "/owner/payments/settings", PG);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(en("uo.ps.title"));
  await expect(page.getByText(upiId)).toBeVisible();
  // Each payment type keeps one way to pay on: with only UPI on, its switch is disabled.
  const types = page.getByRole("region", { name: en("uo.ps.types") });
  await expect(types).toBeVisible();
  await expect(
    types.getByRole("switch", { name: new RegExp(en("uo.ps.byUpi")) }).first(),
  ).toBeVisible();
  await expectNoRawIds(page, "Payment settings");
});
