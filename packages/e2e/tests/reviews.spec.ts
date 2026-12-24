import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { generate } from "otplib";
import {
  bootstrapAccount,
  ADMIN_URL,
  API_URL,
  SEED_OWNER_PHONE,
  WEB_URL,
  clearRateLimits,
  compose,
  randomPhone,
} from "../stack";
import { en, logIn, openOwnerPage, useEnglish, screenshot } from "./helpers";

// Phase 7: a resident who stayed 30+ days writes a review, a moderator publishes it, the owner
// replies, and the listing shows it. Uses the seeded "Sri Sai Ladies Hostel".

const PG = "Sri Sai Ladies Hostel";
const shot = (page: Page, name: string) => screenshot(page, "phase-7", name, { fullPage: true });

const opened: BrowserContext[] = [];
test.afterEach(async () => {
  await Promise.all(opened.splice(0).map((c) => c.close()));
});

async function newPage(browser: Browser, viewport = { width: 1280, height: 900 }) {
  const context = await browser.newContext({ viewport });
  opened.push(context);
  await useEnglish(context);
  return context.newPage();
}

const sql = (q: string) =>
  compose("db", "psql", "-U", "postgres", "-d", "nivasgo", "-qtAc", q).trim();

/** Test setup (local stack only): a resident with this phone who moved in 40 days ago at the PG. */
function residentWithStay(phone: string): void {
  sql(`WITH p AS (SELECT id, operator_id FROM properties WHERE name = '${PG}'),
       bed AS (SELECT ba.bed_id FROM bed_availability ba, p WHERE ba.property_id = p.id
               AND ba.status = 'available' LIMIT 1),
       res AS (INSERT INTO residents (operator_id, full_name, phone, gender, id_type, id_masked, permanent_address,
                 occupation, emergency_contact_name, emergency_contact_phone, consent_version, consent_at)
               SELECT operator_id, 'Harika E2E', '${phone}', 'female', 'aadhaar', 'XXXX-XXXX-1111', 'Test address',
                 'IT employee', 'Test Contact', '+919000099999', 'test', now() FROM p RETURNING id)
       INSERT INTO stays (bed_id, resident_id, move_in_date, rent_paise, deposit_paise)
       SELECT bed.bed_id, res.id, current_date - 40, 900000, 900000 FROM bed, res`);
}

async function moderator(browser: Browser): Promise<Page> {
  const phone = randomPhone();
  bootstrapAccount("--admin", "--owner", "E2E Moderator", "--phone", phone, "--language", "en");
  const page = await newPage(browser);
  await logIn(page, ADMIN_URL, phone);
  await page.getByRole("button", { name: en("mfa.start") }).click();
  const secret = (await page.locator("code").first().innerText()).replace(/\s/g, "");
  await page.getByLabel(en("login.code")).fill(await generate({ secret }));
  await page.getByRole("button", { name: en("mfa.continue") }).click();
  await expect(page).toHaveURL(`${ADMIN_URL}/dashboard`);
  return page;
}

test("a resident reviews the stay, a moderator publishes it, the owner replies", async ({
  browser,
}) => {
  const phone = randomPhone();
  residentWithStay(phone);

  // The resident (a NivasGo account with the same phone) writes the review on a phone.
  const tenant = await newPage(browser, { width: 390, height: 844 });
  await logIn(tenant, WEB_URL, phone, { name: "Harika E2E" }); // as on the resident record
  await expect(tenant).not.toHaveURL(/\/login/);
  // The sign-in code proved this mobile, so the resident record is theirs (ADR 0036 §8). Recording that at code
  // sign-in belongs to the email sign-in change (ADR 0036 §1); until it lands, the test records it.
  sql(`UPDATE users SET phone_verified_at = now() WHERE phone = '${phone}'`);
  await tenant.goto(`${WEB_URL}/reviews`);
  await expect(tenant.getByText(PG)).toBeVisible();
  await tenant
    .getByRole("link", { name: en("review.write") })
    .first()
    .click();
  await expect(tenant.getByRole("heading", { level: 1, name: en("review.title") })).toBeVisible();
  for (const [aspect, n] of [
    ["review.safety", 5],
    ["review.cleanliness", 4],
    ["review.food", 4],
    ["review.ownerWarden", 5],
    ["review.value", 4],
  ] as const) {
    await tenant
      .getByRole("radiogroup", { name: en(aspect) })
      .getByRole("radio", { name: en("review.stars", { n }) })
      .click();
  }
  const text = tenant.getByLabel(en("review.tellOthers"));
  await text.fill("Safe and clean. Call me on 90004 43210 for details");
  await expect(tenant.getByText(en("error.review_contains_contact"))).toBeVisible();
  await expect(tenant.getByRole("button", { name: en("review.submit") })).toBeDisabled();
  const body = `Safe and clean, the warden is strict about gate time. E2E ${Date.now() % 100000}`;
  await text.fill(body);
  await expect(tenant.getByText(/Shown as “Harika · IT employee”/)).toBeVisible();
  await shot(tenant, "write-review-phone");
  await tenant.getByRole("button", { name: en("review.submit") }).click();
  await expect(tenant).toHaveURL(/\/reviews\?sent=1/);
  await expect(tenant.getByRole("status")).toHaveText(en("review.sent"));
  await expect(tenant.getByText(en("review.status.pending"))).toBeVisible();

  // Moderator publishes it.
  const admin = await moderator(browser);
  await admin.getByRole("link", { name: new RegExp(en("admin.reviews")) }).click();
  const item = admin.locator("li", { hasText: body });
  await expect(item).toBeVisible();
  await shot(admin, "moderation-queue");
  await item.getByRole("button", { name: en("admin.publish") }).click();
  await expect(item).toHaveCount(0);

  // It is public (API: no caching in between), signed with first name and occupation only.
  const slug = sql(`SELECT slug FROM properties WHERE name = '${PG}'`);
  const reviews = await (
    await fetch(`${API_URL}/v1/public/listings/${slug}/reviews?limit=50`)
  ).json();
  const pub = reviews.items.find((r: { body: string }) => r.body === body);
  expect(pub.author_display).toBe("Harika · IT employee");
  expect(JSON.stringify(reviews)).not.toContain(phone.slice(3));

  // Owner replies in the console; the resident sees the reply.
  clearRateLimits();
  const owner = await newPage(browser);
  await logIn(owner, WEB_URL, SEED_OWNER_PHONE);
  await expect(owner).not.toHaveURL(/\/login/);
  await openOwnerPage(owner, "/owner/reviews", PG);
  const card = owner.locator("li", { hasText: body });
  await card.getByRole("button", { name: en("oc.rev.reply") }).click();
  await card
    .getByLabel(en("oc.rev.yourReply"))
    .fill("Thank you, Harika. We fixed the hot water timer.");
  await card.getByRole("button", { name: en("oc.rev.postReply") }).click();
  await expect(card.getByText(en("oc.rev.replied"))).toBeVisible();
  await shot(owner, "owner-reviews");

  await tenant.goto(`${WEB_URL}/reviews`);
  await expect(tenant.getByText(en("review.status.published"))).toBeVisible();
  await expect(tenant.getByText(/We fixed the hot water timer/)).toBeVisible();
});

test("listing shows ratings, aspect bars and reviews; search can sort by rating", async ({
  browser,
}) => {
  const page = await newPage(browser);
  await page.goto(`${WEB_URL}/search?city=hyderabad&sort=rating`);
  await expect(
    page
      .locator("select")
      .filter({ has: page.locator('option[value="rating"]') })
      .first(),
  ).toHaveValue("rating");
  const first = page.locator("main article").first();
  // The rating shows on the photo on phones and in the card text from 768px: take the visible one.
  await expect(first.getByText(/★/).locator("visible=true")).toBeVisible();
  await first.locator("h2 a").click();
  await expect(page).toHaveURL(/\/listing\//);
  const section = page.locator("#reviews");
  await expect(section.getByRole("heading", { name: en("reviews.title") })).toBeVisible();
  await expect(section.getByText(en("review.safety"))).toBeVisible();
  await expect(section.locator("article").first()).toBeVisible();
  await section.scrollIntoViewIfNeeded();
  await shot(page, "listing-reviews");
});
