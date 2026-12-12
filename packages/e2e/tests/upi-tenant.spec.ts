import { expect, test, type Page } from "@playwright/test";
import { formatPaise, t } from "@nivasgo/i18n";
import { WEB_URL, compose } from "../stack";
import { en, expectNoRawIds, loginWithOtp, screenshot, useEnglish } from "./helpers";
import {
  UPI_ID,
  UPI_NAME,
  acceptedBooking,
  api,
  newestOrder,
  ownerNotReceived,
  ownerNotReceivedReady,
  ownerReceived,
  ownerRefund,
  resolveReportSql,
} from "./upi-helpers";

// UPI PR 4: the tenant's Pay by UPI on the web. A tenant whose booking was accepted at Sri Sai Ladies Hostel (the seed
// owner has an active, fictional UPI ID and booking amounts by UPI allowed) chooses Pay by UPI, pays in her UPI app,
// says "I've paid", and is told what the owner answered: not received (with the reason, then Pay again), received
// ("Confirmed (paid)"), a problem reported and answered next to the payment, and a refund (RF- and its reason).
// The owner's answers go through the API (the owner screens are UPI PR 5).

test.setTimeout(240_000);

const shot = (page: Page, name: string) => screenshot(page, "upi-tenant", name, { fullPage: true });

test("the tenant pays a booking amount by UPI: waiting, not received, pay again, confirmed, a problem, a refund", async ({
  browser,
}) => {
  const s = await acceptedBooking("Priya");
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await useEnglish(context);
  const page = await context.newPage();
  try {
    await loginWithOtp(page, WEB_URL, s.phone);
    await expect(page).not.toHaveURL(/\/login/);

    // Bookings & visits: Pay opens the choice (the owner takes both ways).
    await page.goto(`${WEB_URL}/bookings?ref=${s.bookingRef}`, { waitUntil: "networkidle" });
    await page.getByTestId("pay-booking").click();
    await expect(page.getByRole("heading", { name: en("upay.choose") })).toBeVisible();
    await expect(page.getByTestId("choose-upi")).toContainText(en("upay.upi.sub"));
    await expect(page.getByRole("button", { name: en("upay.online") })).toBeVisible();
    await expect(page.getByText(en("upay.nofee"))).toBeVisible();
    await shot(page, "1-choose");

    // Pay by UPI: where to pay, what it should show as, the note to copy, the link and the QR.
    await page.getByTestId("choose-upi").click();
    await expect(page).toHaveURL(/\/payment\/upi\/PY-[2-9A-HJ-NP-Z]{6}$/);
    await expect(page.getByTestId("upi-id")).toHaveText(UPI_ID);
    await expect(page.getByText(UPI_NAME.toUpperCase()).first()).toBeVisible();
    const order1 = await newestOrder(s);
    await expect(page.getByTestId("upi-note")).toContainText(order1.ref);
    await expect(page.getByTestId("upi-open")).toHaveAttribute("href", /^upi:\/\/pay\?/);
    await expect(page.getByTestId("upi-qr")).toBeHidden(); // phones: behind the Show QR button
    await page.getByTestId("upi-show-qr").click();
    await expect(page.getByTestId("upi-qr")).toBeVisible();
    await shot(page, "2-pay-by-upi");
    await expectNoRawIds(page, "pay by UPI");

    // A reference that is not 12 digits is refused on screen; a good one (or none) goes through.
    await page.getByTestId("upi-ref").fill("1234");
    await expect(page.getByText(en("upay.refInvalid"))).toBeVisible();
    await expect(page.getByTestId("upi-paid")).toBeDisabled();
    await page.getByTestId("upi-ref").fill("632145890123");
    await page.getByTestId("upi-paid").click();
    const waiting = page.getByTestId("upi-state");
    await expect(waiting).toHaveAttribute("data-state", "waiting");
    await expect(waiting).toContainText("Waiting for Ramesh to confirm");
    await expect(waiting).toContainText("6321 4589 0123"); // the UPI reference she gave
    await shot(page, "3-waiting");

    // The owner did not get it: the tenant sees the owner's reason, Pay again, Report a problem.
    await ownerNotReceived(s, order1.id, "Amount is not in my account yet.");
    await page.reload({ waitUntil: "networkidle" });
    await expect(waiting).toHaveAttribute("data-state", "not_received");
    await expect(waiting).toContainText("Amount is not in my account yet.");
    await expect(page.getByTestId("upi-report-open")).toBeVisible();
    await shot(page, "4-not-received");
    // On Bookings & visits only the card's Pay again is offered: the booking's own Pay button is hidden.
    await page.goto(`${WEB_URL}/bookings?ref=${s.bookingRef}`, { waitUntil: "networkidle" });
    const booking = page.getByRole("region", { name: s.property }).first();
    await expect(booking.getByTestId("upi-state")).toHaveAttribute("data-state", "not_received");
    await expect(booking.getByTestId("upi-start-again")).toHaveText(en("upay.nr.pay"));
    await expect(booking.getByTestId("pay-booking")).toHaveCount(0);
    await shot(page, "4b-not-received-booking");
    await page.goto(`${WEB_URL}/payment/upi/${order1.ref}`, { waitUntil: "networkidle" });

    // Pay again: a fresh order (a new PY-), paid and received.
    await page.getByTestId("upi-start-again").click();
    await expect(page.getByTestId("upi-id")).toHaveText(UPI_ID);
    const order2 = await newestOrder(s);
    expect(order2.ref).not.toBe(order1.ref);
    await page.getByTestId("upi-paid").click();
    await expect(page.getByTestId("upi-state")).toHaveAttribute("data-state", "waiting");
    await ownerReceived(s, order2.id);

    // Bookings & visits: Confirmed (paid), and the payment's card.
    await page.goto(`${WEB_URL}/bookings?ref=${s.bookingRef}`, { waitUntil: "networkidle" });
    const detail = page.getByRole("region", { name: s.property }).first();
    await expect(detail.getByTestId("upi-state")).toHaveAttribute("data-state", "confirmed");
    await expect(detail.getByTestId("upi-state")).toContainText(en("booking.confirmed"));
    await shot(page, "5-confirmed");

    // A problem reported about the payment, then support's answer, both next to the payment.
    await detail.getByTestId("upi-report-open").click();
    await detail
      .getByLabel(en("upay.report.what"))
      .fill("I paid twice from my UPI app and want one of the two back.");
    await detail.getByRole("button", { name: en("upay.report.send") }).click();
    await expect(detail.getByTestId("upi-report")).toHaveAttribute("data-status", "open");
    await expect(detail.getByTestId("upi-report")).toContainText(en("upay.report.waiting"));
    await shot(page, "6-problem-reported");
    compose(
      "db",
      "psql",
      "-U",
      "postgres",
      "-d",
      "nivasgo",
      "-qc",
      resolveReportSql(order2.ref, "We checked with the owner: one payment is refunded to you."),
    );
    await page.reload({ waitUntil: "networkidle" });
    await expect(detail.getByTestId("upi-report")).toHaveAttribute("data-status", "resolved");
    await expect(detail.getByTestId("upi-report")).toContainText("one payment is refunded to you.");
    await shot(page, "7-problem-answered");

    // The tenant cancels the paid booking: a reason they pick (none is chosen for them), then a confirm step with
    // the amount and what happens to it (paid by UPI: the owner sends it back).
    await page.goto(`${WEB_URL}/bookings?ref=${s.bookingRef}`, { waitUntil: "networkidle" });
    await detail.getByRole("button", { name: en("request.cancelBooking") }).click();
    const dialog = page.getByTestId("cancel-dialog");
    await expect(dialog.getByRole("radio", { checked: true })).toHaveCount(0);
    await expect(dialog.getByRole("button", { name: en("cancel.continue") })).toBeDisabled();
    await dialog.getByLabel(en("cancel.plans_changed")).check();
    await dialog.getByRole("button", { name: en("cancel.continue") }).click();
    const amount = formatPaise(order2.amount_paise);
    await expect(dialog.getByTestId("cancel-confirm")).toContainText(amount);
    await expect(dialog.getByTestId("cancel-money")).toHaveText(
      en("cancel.money.owner_refunds_upi", { amount }),
    );
    await shot(page, "7b-cancel-confirm");
    await dialog.getByRole("button", { name: en("request.cancelBooking") }).click();
    await expect(detail.getByText(`Cancelled · ${en("cancel.plans_changed")}`)).toBeVisible();
    // The owner records the refund: RF- and the owner's reason.
    await ownerRefund(s, order2.id, "Booking cancelled, refunded to your UPI app");
    await page.goto(`${WEB_URL}/payment/upi/${order2.ref}`, { waitUntil: "networkidle" });
    const refunded = page.getByTestId("upi-state");
    await expect(refunded).toHaveAttribute("data-state", "refunded");
    await expect(refunded).toContainText(/RF-[2-9A-HJ-NP-Z]{6}/);
    await expect(refunded).toContainText("Booking cancelled, refunded to your UPI app");
    await shot(page, "8-refunded");
    await expectNoRawIds(page, "refunded payment");
  } finally {
    await context.close();
  }
});

test("a ready Not received reason reaches a Telugu tenant in Telugu", async ({ browser }) => {
  const s = await acceptedBooking("Lahari");
  const order = await api<{ id: string; ref: string; amount_paise: number }>(
    "POST",
    `/v1/bookings/${s.bookingId}/pay-by-upi`,
    s.tenant,
  );
  await api("POST", "/v1/upi-payments/i-have-paid", s.tenant, { payment_id: order.id });
  await ownerNotReceivedReady(s, order.id, "amount_less");

  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await useEnglish(context); // the login helper reads English labels
  const page = await context.newPage();
  try {
    await loginWithOtp(page, WEB_URL, s.phone);
    await context.addCookies([{ name: "nivasgo-locale", value: "te", url: WEB_URL }]);
    await page.goto(`${WEB_URL}/bookings?ref=${s.bookingRef}`, { waitUntil: "networkidle" });
    const state = page.getByRole("region", { name: s.property }).first().getByTestId("upi-state");
    await expect(state).toHaveAttribute("data-state", "not_received");
    const amount = formatPaise(order.amount_paise);
    await expect(state).toContainText(t("te", "uo.nr.amount_less", { amount, ref: order.ref }));
    await expect(state).not.toContainText(en("uo.nr.amount_less", { amount, ref: order.ref }));
    await shot(page, "te-4b-not-received-ready-reason");
  } finally {
    await context.close();
  }
});
