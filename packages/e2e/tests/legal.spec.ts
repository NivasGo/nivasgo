import { expect, test } from "@playwright/test";
import { COMPANY, GRIEVANCE_OFFICER } from "@nivasgo/i18n";
import { WEB_URL } from "../stack";
import { en, useEnglish } from "./helpers";

// Phase 11: the legal pages (drafts until counsel signs off), reachable from every public page's footer,
// in English and Telugu, on a 360px phone.

test("legal pages: footer links, draft notice, version, company details, grievance officer", async ({
  page,
  context,
}) => {
  await useEnglish(context);
  await page.goto(`${WEB_URL}/`);
  await page
    .getByRole("navigation", { name: en("legal.nav.title") })
    .getByRole("link", { name: en("footer.terms") })
    .click();
  await expect(page).toHaveURL(/\/legal\/terms$/);
  await expect(page.getByRole("heading", { level: 1, name: en("legal.nav.terms") })).toBeVisible();
  await expect(page.getByRole("note")).toHaveText(en("legal.draft"));
  await expect(page.getByText(/Version 2027-01-v1/)).toBeVisible();
  await expect(page.locator("main section[id] > h2")).toHaveCount(11);
  // The operator is named (footer) with the support mailbox; no CIN, registered office or other company details.
  await expect(page.locator("footer")).toContainText(`Operated by ${COMPANY.legalName}.`);
  await expect(page.locator("main")).toContainText(COMPANY.email);
  await expect(page.locator("body")).not.toContainText(/\bCIN\b|Registered office/);

  for (const [path, title, sections] of [
    ["/legal/privacy", "legal.nav.privacy", 13],
    ["/legal/refunds", "legal.nav.refunds", 5],
  ] as const) {
    await page.goto(`${WEB_URL}${path}`);
    await expect(page.getByRole("heading", { level: 1, name: en(title) })).toBeVisible();
    await expect(page.locator("main section[id] > h2")).toHaveCount(sections);
  }

  await page.goto(`${WEB_URL}/legal/grievance`);
  const officer = page.getByTestId("grievance-officer");
  await expect(officer).toBeVisible();
  // Name, designation and email; no phone number. Response times, no "to confirm" note.
  await expect(officer).toContainText(GRIEVANCE_OFFICER.name);
  await expect(officer).toContainText(en("legal.grievance.designation"));
  await expect(officer.getByRole("link", { name: GRIEVANCE_OFFICER.email })).toHaveAttribute(
    "href",
    `mailto:${GRIEVANCE_OFFICER.email}`,
  );
  await expect(page.getByText(en("legal.grievance.times"))).toBeVisible();
  await expect(page.getByText(/Version 2027-01-v1/)).toBeVisible();

  expect((await page.request.get(`${WEB_URL}/legal/nope`)).status()).toBe(404);
});

test.describe("phone (360px)", () => {
  test.use({ viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true });

  test("legal pages render in Telugu and fit the screen", async ({ page, context }) => {
    await context.addCookies([{ name: "nivasgo-locale", value: "te", url: WEB_URL }]);
    await page.goto(`${WEB_URL}/legal/privacy`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("గోప్యతా విధానం");
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });
});

test("delete-account: public page says what is erased, what is kept and how to ask", async ({
  page,
  context,
}) => {
  await useEnglish(context);
  await page.goto(`${WEB_URL}/delete-account`);
  await expect(
    page.getByRole("heading", { level: 1, name: en("deleteAccount.title") }),
  ).toBeVisible();
  for (const h of ["erased.h", "kept.h", "how.h", "wait.h", "help.h"] as const)
    await expect(
      page.getByRole("heading", { level: 2, name: en(`deleteAccount.${h}`) }),
    ).toBeVisible();
  await expect(page.getByText(en("deleteAccount.how.4"))).toBeVisible();
  // The footer links to it from every public page.
  await page.goto(`${WEB_URL}/`);
  await expect(page.locator('footer a[href="/delete-account"]').first()).toBeAttached();
});
