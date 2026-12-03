import { expect, test, type Page } from "@playwright/test";
import { WEB_URL } from "../stack";
import { en, useEnglish } from "./helpers";

// Every footer link, clicked from the home page (client-side navigation, as a visitor does): the page
// heading renders, the error page does not, and nothing is logged to the console as an error. At a laptop
// width (footer columns) and a phone width (footer accordions). Also the 404 and its two ways out.

async function footerHrefs(page: Page): Promise<string[]> {
  return page
    .locator("footer a[href^='/']")
    .evaluateAll((links) => [...new Set(links.map((a) => a.getAttribute("href") ?? ""))]);
}

for (const size of [
  { width: 1366, height: 768, phone: false },
  { width: 390, height: 844, phone: true },
]) {
  test(`every footer link opens its page at ${size.width}px`, async ({ browser }) => {
    test.setTimeout(240_000);
    const context = await browser.newContext({
      viewport: { width: size.width, height: size.height },
      isMobile: size.phone,
      hasTouch: size.phone,
    });
    await useEnglish(context);
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(m.text());
    });
    page.on("pageerror", (e) => errors.push(e.message));

    await page.goto(`${WEB_URL}/`);
    const hrefs = (await footerHrefs(page)).filter((h) => h !== "/");
    expect(hrefs).toEqual(
      expect.arrayContaining([
        "/legal/terms",
        "/legal/privacy",
        "/legal/refunds",
        "/legal/grievance",
      ]),
    );

    const problems: string[] = [];
    for (const href of hrefs) {
      await page.goto(`${WEB_URL}/`);
      await page.waitForLoadState("networkidle");
      errors.length = 0;
      const link = page.locator(`footer a[href="${href}"]`).first();
      if (size.phone) {
        // On phones the link columns are accordions: open the one that holds this link.
        const group = page.locator("footer details", { has: link });
        if ((await group.count()) && !(await group.first().getAttribute("open")))
          await group.first().locator("summary").click();
      }
      await link.scrollIntoViewIfNeeded();
      const path = href.split("#")[0]!;
      await Promise.all([page.waitForURL((u) => u.pathname === path), link.click()]);
      await page.waitForLoadState("networkidle");
      const h1 = page.getByRole("heading", { level: 1 });
      if (!(await h1.first().isVisible())) problems.push(`${href}: no page heading`);
      if (await page.getByRole("heading", { name: en("error.pageTitle") }).isVisible())
        problems.push(`${href}: error page shown`);
      if (await page.getByRole("heading", { name: en("notFound.title") }).isVisible())
        problems.push(`${href}: 404`);
      for (const e of errors) problems.push(`${href}: console error: ${e.slice(0, 200)}`);
    }
    expect(problems, problems.join("\n")).toEqual([]);
    await context.close();
  });
}

test("the 404 page explains and offers home and search", async ({ page }) => {
  await useEnglish(page.context());
  const res = await page.goto(`${WEB_URL}/no-such-page`);
  expect(res?.status()).toBe(404);
  await expect(page.getByRole("heading", { level: 1, name: en("notFound.title") })).toBeVisible();
  await expect(page.getByRole("link", { name: "NivasGo" })).toBeVisible();
  await page.getByRole("link", { name: en("status.searchPlaces") }).click();
  await expect(page).toHaveURL(/\/search/);
  await page.goto(`${WEB_URL}/no-such-page`);
  await page.getByRole("link", { name: en("notFound.home") }).click();
  await expect(page).toHaveURL(`${WEB_URL}/`);
});
