import { expect, test, type Page } from "@playwright/test";
import { WEB_URL, randomPhone } from "../stack";
import { chooseOption, en, logIn, useEnglish, screenshot, openPhoneFilters } from "./helpers";

// Phase 3: search and listings on the tenant site, against the seeded stack.
// Screenshots of key screens go to screenshots/ (helpers.ts: screenshot; CI uploads them as ci-screenshots).

const shot = (page: Page, name: string) => screenshot(page, "phase-3", name);

async function noHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow, "page wider than the viewport").toBeLessThanOrEqual(0);
}

test.beforeEach(async ({ context }) => {
  await useEnglish(context);
});

test("search: suggestions, locality results, filters, sort, map", async ({ page }) => {
  await page.goto(`${WEB_URL}/`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(en("home.band.title"));
  await expect(page.getByText(/beds? available/).first()).toBeVisible();
  await shot(page, "home-desktop");

  // The hero's "Where" field suggests localities, landmarks and places as you type.
  const box = page.getByRole("combobox", { name: en("home.search.where") });
  await box.fill("gachi");
  const option = page.getByRole("option", { name: /^Gachibowli\s*Area · Hyderabad · \d+ places?/ });
  await expect(option).toBeVisible();
  await option.click();

  await expect(page).toHaveURL(/\/search\?.*locality=gachibowli/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    en("search.heading.any", { type: en("kinds.any"), place: "Gachibowli" }),
  );
  await expect(
    page.getByText(/places?\s·\s\d+\sbeds\savailable/).locator("visible=true"),
  ).toBeVisible();
  const results = page.locator("main article");
  await expect(results.first()).toBeVisible();
  await shot(page, "search-desktop");

  // A filter applies at once and is reflected in the URL (shareable).
  const chipRow = page.getByRole("group", { name: en("chip.label") });
  await chipRow.getByRole("button", { name: en("filters.room") }).click();
  await chipRow.getByRole("link", { name: en("room.ac"), exact: true }).click();
  await expect(page).toHaveURL(/ac=1/);
  await page.waitForLoadState("networkidle");
  for (const row of await results.all()) await expect(row).toContainText("AC");

  // Rent validation in the user's language (More filters: the full form).
  await page.getByRole("button", { name: new RegExp(en("chip.more")) }).click();
  const more = page.getByRole("dialog", { name: en("filters.title") });
  await more.getByLabel(en("filters.rentMin")).fill("9000");
  await more.getByLabel(en("filters.rentMax")).fill("5000");
  await more
    .getByRole("button", { name: /^Show (\d+ places|1 place|results)$|^No places match$/ })
    .click();
  await expect(more.getByRole("alert")).toHaveText(en("filters.rentInvalid"));
  await page.keyboard.press("Escape");

  await chooseOption(page.getByLabel(en("sort.label")), en("sort.chip.distance"));
  await expect(page).toHaveURL(/sort=distance/);

  await page.getByRole("link", { name: en("search.showMap") }).click();
  await expect(page.getByRole("img", { name: en("map.title") })).toBeVisible();
  await expect(page.getByText(en("map.approximate"))).toBeVisible();
});

test("where picker, laptop: city tabs, areas first, type and count on each row, typed letters in bold", async ({
  page,
}) => {
  await page.goto(`${WEB_URL}/`);
  const box = page.getByRole("combobox", { name: en("home.search.where") });
  await box.fill("gachi");
  const dropdown = page.getByTestId("where-dropdown");
  await expect(dropdown).toBeVisible();
  const tabs = dropdown.getByRole("tablist", { name: en("where.city") });
  await expect(tabs.getByRole("tab", { name: "Hyderabad" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(tabs.getByRole("tab", { name: "Vijayawada" })).toBeVisible();

  const rows = dropdown.getByRole("option");
  await expect(rows.first()).toContainText(/Area · Hyderabad · \d+ places?/);
  await expect(rows.first().locator("b")).toHaveText(/^gachi$/i); // the letters typed
  // Colleges, offices and metro come after the areas, under their own heading, each with its type.
  await expect(dropdown.getByText(en("where.group"))).toBeVisible();
  const stop = rows.filter({ hasText: "Gachibowli bus stop" });
  await expect(stop).toContainText(en("where.kind.bus"));
  await expect(stop).toContainText(/places? within 2 km/);
  const order = await rows.evaluateAll((els) => els.map((e) => e.getAttribute("data-kind")));
  expect(order.indexOf("locality")).toBeLessThan(order.indexOf("bus"));
  // Names wrap; they are never cut off with "...".
  const overflow = await rows
    .first()
    .locator("span span")
    .first()
    .evaluate((e) => getComputedStyle(e).textOverflow);
  expect(overflow).not.toBe("ellipsis");

  await tabs.getByRole("tab", { name: "Vijayawada" }).click();
  await expect(dropdown.getByText(en("search.noSuggestions"))).toBeVisible();
  await tabs.getByRole("tab", { name: "Hyderabad" }).click();
  await rows.first().click();
  await expect(page).toHaveURL(/\/search\?.*locality=gachibowli/);
});

test("where picker, phone: full screen with City, Places near me and Popular; typing lists matches", async ({
  browser,
}) => {
  const context = await browser.newContext({ viewport: { width: 360, height: 780 } });
  await useEnglish(context);
  const page = await context.newPage();
  await page.goto(`${WEB_URL}/`);
  await page.getByRole("combobox", { name: en("home.search.where") }).click();
  const sheet = page.getByTestId("where-sheet");
  await expect(sheet).toBeVisible();
  await expect(sheet.getByText(en("where.city"), { exact: true })).toBeVisible();
  await expect(sheet.getByRole("tab", { name: "Hyderabad" })).toBeVisible();
  await expect(sheet.getByRole("button", { name: new RegExp(en("where.nearMe")) })).toBeVisible();
  await expect(sheet.getByText(en("where.popular", { city: "Hyderabad" }))).toBeVisible();
  await noHorizontalScroll(page);
  await page.getByTestId("where-sheet-input").fill("gachi");
  const first = sheet.getByRole("option").first();
  await expect(first).toContainText(/Area · Hyderabad · \d+ places?/);
  await first.click();
  await expect(page).toHaveURL(/\/search\?.*locality=gachibowli/);
  await context.close();
});

test("listing page: rooms, verification, approximate location, no address", async ({ page }) => {
  await page.goto(`${WEB_URL}/search?city=hyderabad&locality=gachibowli`);
  await page.locator("main article h2 a").first().click();
  await expect(page).toHaveURL(/\/listing\//);
  const name = await page.getByRole("heading", { level: 1 }).innerText();
  expect(name.length).toBeGreaterThan(3);

  await expect(page.getByRole("heading", { name: en("room.choose") })).toBeVisible();
  await expect(page.locator("#rooms").getByText(en("room.perBed")).first()).toBeVisible();
  await expect(page.getByText(en("location.approx")).first()).toBeVisible();
  await expect(page.getByRole("heading", { name: en("safety.section") })).toBeVisible();
  const body = await page.locator("main").innerText();
  expect(body).not.toMatch(/Demo Street|Plot \d+/); // seed street addresses never appear
  const ld = await page.locator('script[type="application/ld+json"]').first().textContent();
  expect(JSON.parse(ld ?? "{}")["@type"]).toBe("Hostel");
  expect(ld).not.toMatch(/latitude|geo"/);
  await shot(page, "listing-desktop");
});

test("shortlist: kept on the device without login, merged into the account at login", async ({
  page,
}) => {
  await page.goto(`${WEB_URL}/search?city=hyderabad`);
  await page.locator("main article h2 a").first().click();
  await expect(page).toHaveURL(/\/listing\//);
  const name = await page.getByRole("heading", { level: 1 }).innerText();

  // No login asked: the heart saves on this device.
  await page
    .getByRole("button", { name: en("shortlist.addNamed", { name }) })
    .first()
    .click();
  await expect(
    page.getByRole("button", { name: en("shortlist.removeNamed", { name }) }).first(),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/listing\//);
  await page.goto(`${WEB_URL}/shortlist`);
  await expect(page.getByText(en("shortlist.deviceNote"))).toBeVisible();
  await expect(page.locator("main article")).toContainText(name);

  // Logging in merges it into the account.
  await page
    .locator("main")
    .getByRole("link", { name: en("login"), exact: true })
    .click();
  await logIn(page, WEB_URL, randomPhone(), { keepUrl: true });
  await expect(page).toHaveURL(`${WEB_URL}/shortlist`);
  await expect(page.getByText(en("shortlist.deviceNote"))).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(en("shortlist.title"));
  await expect(page.locator("main article")).toContainText(name);
  await shot(page, "shortlist-desktop");
});

test("SEO: locality page metadata, JSON-LD, sitemap and robots", async ({ page, request }) => {
  await page.goto(`${WEB_URL}/pg/hyderabad/gachibowli/girls`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    en("search.titleIn.girls", { place: "Gachibowli" }),
  );
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    "href",
    /\/pg\/hyderabad\/gachibowli\/girls$/,
  );
  const types = await page
    .locator('script[type="application/ld+json"]')
    .evaluateAll((els) => els.map((e) => JSON.parse(e.textContent ?? "{}")["@type"]));
  expect(types).toEqual(expect.arrayContaining(["BreadcrumbList", "ItemList"]));
  expect(await page.locator('meta[name="robots"]').count()).toBe(0); // indexable when it has listings

  await page.goto(`${WEB_URL}/search?city=hyderabad`);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);

  // Crawlers get a real 404 (Next resolves metadata before streaming for them); browsers get the
  // not-found page with noindex.
  const bot = { headers: { "User-Agent": "Mozilla/5.0 (compatible; Googlebot/2.1)" } };
  expect((await request.get(`${WEB_URL}/pg/atlantis`, bot)).status()).toBe(404);
  expect((await request.get(`${WEB_URL}/listing/no-such-listing-xyz`, bot)).status()).toBe(404);
  const sitemap = await (await request.get(`${WEB_URL}/sitemap.xml`)).text();
  expect(sitemap).toContain("/pg/hyderabad/gachibowli");
  expect(sitemap).toMatch(/\/listing\/[a-z0-9-]+/);
  const robots = await (await request.get(`${WEB_URL}/robots.txt`)).text();
  expect(robots).toContain("Disallow: /"); // local/staging sites are never indexed
});

test("Telugu: home and search render in Telugu", async ({ page, context }) => {
  await context.addCookies([{ name: "nivasgo-locale", value: "te", url: WEB_URL }]);
  await page.goto(`${WEB_URL}/`);
  await expect(page.locator("html")).toHaveAttribute("lang", "te");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("మీ నివాసం");
  await page.goto(`${WEB_URL}/pg/hyderabad/gachibowli`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("గచ్చిబౌలి");
  await shot(page, "search-telugu-desktop");
});

test.describe("phone (360px)", () => {
  test.use({ viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true });

  test("home, search with the filter dialog, and listing fit the screen", async ({ page }) => {
    await page.goto(`${WEB_URL}/`);
    await noHorizontalScroll(page);
    await expect(page.getByRole("navigation", { name: en("nav.main") }).last()).toBeVisible();
    await shot(page, "home-phone");

    await page.goto(`${WEB_URL}/search?city=hyderabad&locality=gachibowli`);
    await noHorizontalScroll(page);
    await openPhoneFilters(page);
    await page.getByRole("button", { name: en("chip.more") }).click();
    const dialog = page.getByRole("dialog", { name: en("filters.title") });
    await expect(dialog).toBeVisible();
    await shot(page, "filters-phone");
    await dialog.getByLabel(en("filters.verifiedOnly")).check();
    await dialog
      .getByRole("button", { name: /^Show (\d+ places|1 place|results)$|^No places match$/ })
      .click();
    await expect(page).toHaveURL(/verified=1/);
    await expect(
      page.getByRole("button", { name: `${en("chip.more")} · 1`, exact: true }),
    ).toBeVisible();

    await page.locator("main article h2 a").first().click();
    await expect(page).toHaveURL(/\/listing\//);
    await noHorizontalScroll(page);
    await shot(page, "listing-phone");
  });
});
