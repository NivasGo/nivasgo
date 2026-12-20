import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
// Run: node scripts/local-test.mjs e2e packages/e2e/tests/<copy of this file>.spec.ts (fresh stack); kept here as the record.
import { WEB_URL, clearRateLimits, messageFromMailpit } from "../stack";
import { en, logIn, openOwnerPage, useEnglish } from "../tests/helpers";

// Evidence screenshots for the meter readings screens (docs/PLAYBOOK.md H1), from the fresh local stack that
// scripts/local-test.mjs builds. Seed demo accounts only. Files: docs/qa/2026-12-20-meter-readings/.
const out = fileURLToPath(new URL("../../../docs/qa/2026-12-20-meter-readings/", import.meta.url));
test.setTimeout(240_000);

async function shot(
  page: Page,
  name: string,
  width: number,
  lang: "en" | "te",
  fill?: () => Promise<void>,
) {
  await page.context().addCookies([{ name: "nivasgo-locale", value: lang, url: WEB_URL }]);
  await page.setViewportSize({ width, height: width < 800 ? 844 : 900 });
  await page.reload({ waitUntil: "networkidle" });
  await fill?.();
  mkdirSync(out, { recursive: true });
  await page.screenshot({ path: `${out}local-fresh-${name}-${width}-${lang}.png`, fullPage: true });
}

test("meter readings screenshots", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  await useEnglish(context);
  const page = await context.newPage();
  clearRateLimits();
  await logIn(page, WEB_URL, "+919000010002");
  await openOwnerPage(page, "/owner/meter-readings", "Orchid House");

  const rows = page
    .getByTestId("meter-row")
    .filter({ hasNot: page.getByTestId("meter-recorded") })
    .filter({ hasText: /Last: / });
  const lastOf = async (i: number) =>
    Number(/Last: ([\d,]+)/.exec(await rows.nth(i).innerText())?.[1]?.replace(/,/g, ""));
  const first = rows.first();
  const label = (await first.locator("b").first().innerText()).trim();
  const [place = "", firstName = ""] = label.split(" · ");
  const label1 = (await rows.nth(1).locator("b").first().innerText()).trim();
  const l0 = await lastOf(0);
  const l1 = await lastOf(1);
  const byLabel = (l: string) =>
    page.getByTestId("meter-row").filter({ hasText: l }).getByRole("textbox");
  const fillList = async () => {
    await byLabel(label1).fill(String(l1 + 120));
    await byLabel(label).fill(String(l0 + 64));
  };
  await shot(page, "meter-list", 1366, "en", fillList);
  await shot(page, "meter-list", 390, "en", fillList);
  await shot(page, "meter-list", 390, "te", fillList);
  await page.context().addCookies([{ name: "nivasgo-locale", value: "en", url: WEB_URL }]);

  // The resident page card.
  await page.goto(`${WEB_URL}/owner/residents?state=current`, { waitUntil: "networkidle" });
  await page
    .getByRole("link", { name: new RegExp(firstName) })
    .first()
    .click();
  const card = page.getByTestId("meter-card");
  await expect(card).toBeVisible();
  const lastReading = Number(/Last: ([\d,]+)/.exec(await card.innerText())?.[1]?.replace(/,/g, ""));
  const fillCard = () =>
    page
      .getByTestId("meter-card")
      .getByRole("textbox")
      .fill(String(lastReading + 64));
  await fillCard();
  await expect(card.getByText("64 units × ₹9 = ₹576")).toBeVisible();
  await shot(page, "resident-meter", 1366, "en", fillCard);
  await shot(page, "resident-meter", 390, "en", fillCard);
  await shot(page, "resident-meter", 390, "te", fillCard);
  await page.context().addCookies([{ name: "nivasgo-locale", value: "en", url: WEB_URL }]);
  await page.reload({ waitUntil: "networkidle" });
  await page
    .getByTestId("meter-card")
    .getByRole("textbox")
    .fill(String(lastReading + 64));
  await page
    .getByTestId("meter-card")
    .getByRole("button", { name: en("meter.save") })
    .click();
  await expect(page.getByTestId("meter-card").getByText(en("meter.saved"))).toBeVisible();
  await shot(page, "resident-meter-saved", 390, "en");
  await page.context().addCookies([{ name: "nivasgo-locale", value: "en", url: WEB_URL }]);

  // Pending rent and the resident's pay link.
  await openOwnerPage(page, "/owner/payments", "Orchid House");
  await page.getByRole("button", { name: en("oc.pay.billRun") }).click();
  await expect(page.getByRole("status")).toHaveText(
    / rent (added for \d+ residents?|already added)\./,
  );
  await page.reload({ waitUntil: "networkidle" });
  const item = page
    .locator("li", { hasText: `${place} · ` })
    .filter({ hasText: firstName })
    .first();
  await expect(item).toContainText("incl. electricity");
  await shot(page, "payments-pending", 390, "en");
  const since = new Date();
  await item.getByRole("button", { name: en("oc.pay.sendLink") }).click();
  await expect(page.getByText(/Pay link sent to .+ by SMS\/WhatsApp\./)).toBeVisible();
  const text = await messageFromMailpit("rent.payment_link to", since);
  const url = /https?:\/\/\S+\/pay\/[A-Za-z0-9_-]{16,64}/.exec(text)?.[0] ?? "";
  const tenant = await (
    await browser.newContext({ viewport: { width: 390, height: 844 } })
  ).newPage();
  await tenant.goto(`${WEB_URL}${new URL(url).pathname}`, { waitUntil: "networkidle" });
  await expect(tenant.getByTestId("pay-parts")).toBeVisible();
  await shot(tenant, "pay-link", 390, "en");
  await shot(tenant, "pay-link", 390, "te");
});
