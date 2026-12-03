import { expect, test } from "@playwright/test";
import { WEB_URL } from "../stack";
import { en, useEnglish } from "./helpers";

// Phase 11: the legal pages (drafts until counsel signs off), reachable from every public page's footer,
// in English and Telugu, on a 360px phone.

test("legal pages: footer links, draft notice, version, grievance officer from config", async ({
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
  await expect(page.getByText(/Version 2026-11-v1/)).toBeVisible();
  await expect(page.locator("main").getByRole("heading", { level: 2 })).toHaveCount(10);

  for (const [path, title, sections] of [
    ["/legal/privacy", "legal.nav.privacy", 9],
    ["/legal/refunds", "legal.nav.refunds", 5],
  ] as const) {
    await page.goto(`${WEB_URL}${path}`);
    await expect(page.getByRole("heading", { level: 1, name: en(title) })).toBeVisible();
    await expect(page.locator("main").getByRole("heading", { level: 2 })).toHaveCount(sections);
  }

  await page.goto(`${WEB_URL}/legal/grievance`);
  const officer = page.getByTestId("grievance-officer");
  await expect(officer).toBeVisible();
  // The local stack has no officer configured: each detail says it will be announced (never invented).
  await expect(officer.getByText(en("legal.grievance.notSet")).first()).toBeVisible();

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
