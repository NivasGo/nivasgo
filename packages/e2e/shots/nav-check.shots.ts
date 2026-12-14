import { execSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { t } from "@nivasgo/i18n";
import { test, type Browser, type Locator, type Page } from "@playwright/test";
import { ADMIN_URL, WEB_URL } from "../stack";
import { en, loginWithOtp, useEnglish } from "../tests/helpers";

// Owner navigation check (CLAUDE.md "Definition of done"; Srini, 2026-12-07). Against the running local stack
// (`pnpm local:up`), as the seed owner of Ashoka Men's PG: from Today, count the taps to Record rent, Add expense,
// this month's profit, resident "Mahesh", pay staff "Ramu" and Plan & billing at 390, 768 and 1366, note whether
// every tap target and the goal were on screen without scrolling, and write the table to
// docs/qa/<QA_DIR>/NAV-CHECK.md. Fails if a daily task takes more than 2 taps. The second test takes the nav
// screenshots (English and Telugu; owner, warden, staff, admin).
//   $env:QA_DIR = "2026-12-07-owner-pass"; pnpm --filter @nivasgo/e2e exec playwright test -c playwright.shots.config.ts nav-check.shots.ts

const QA_DIR = process.env.QA_DIR ?? "2026-12-07-owner-pass";
const outDir = fileURLToPath(new URL(`../../../docs/qa/${QA_DIR}/`, import.meta.url));
const PREFIX = process.env.QA_PREFIX ?? "local-fresh-";
const OWNER = "+919000010001"; // Ramesh K., Sri Sai Hostels: runs Ashoka Men's PG (seed)
const WARDEN = "+919000019998"; // Demo Warden, Ashoka Men's PG
const STAFF = "+919000019992"; // Ramu, cleaner at Ashoka Men's PG
const ADMIN = "+919000019999";
const PROPERTY = "Ashoka Men's PG";
const SIZES = [
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 1366, height: 768 },
] as const;
const MAX_DAILY_TAPS = 2;

test.describe.configure({ mode: "serial" });
test.setTimeout(600_000);
test.use({ actionTimeout: 30_000, navigationTimeout: 90_000 });

async function person(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  await useEnglish(context);
  const page = await context.newPage();
  page.on("console", (m) => {
    if (m.type() === "error")
      console.log(`console error on ${page.url()}: ${m.text().slice(0, 200)}`);
  });
  return page;
}

async function settle(page: Page): Promise<void> {
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(250);
}

/** Works on Ashoka Men's PG (the header's property switcher). */
async function chooseProperty(page: Page): Promise<void> {
  await page.goto(`${WEB_URL}/owner`);
  const switcher = page.getByLabel(en("oc.switchProperty"));
  const value = await switcher.locator("option", { hasText: PROPERTY }).getAttribute("value");
  if (value && (await switcher.inputValue()) !== value) {
    await switcher.selectOption(value);
    await page.waitForLoadState("networkidle");
  }
}

/** True when the whole element is inside the window as it is now (nobody scrolled to it). */
async function onScreen(page: Page, target: Locator): Promise<boolean> {
  const box = await target.boundingBox();
  const view = page.viewportSize();
  if (!box || !view) return false;
  return (
    box.y >= 0 && box.x >= 0 && box.y + box.height <= view.height && box.x + box.width <= view.width
  );
}

const menu = (page: Page) => page.getByRole("navigation", { name: en("oc.menu") });
const more = (page: Page) => page.getByRole("navigation", { name: en("oc.nav.more") });
const shown = (l: Locator) => l.filter({ visible: true }).first();

/** One more Pay by UPI payment waiting for Received on Today (the resident said they paid; fictional demo data). */
function seedUpiPayment(): void {
  execSync(
    `docker exec -i ${process.env.NAV_DB_CONTAINER ?? "nivasgo-local-postgres-1"} psql -U ${process.env.NAV_DB_USER ?? "postgres"} -d nivasgo -v ON_ERROR_STOP=1 -q`,
    {
      input: `INSERT INTO payment_orders (reference, operator_id, property_id, purpose, stay_id, payer_user_id,
           amount_paise, payment_method, upi_id_id, status, expires_at, tenant_says_paid_at, tenant_upi_ref)
      SELECT 'ng_' || encode(gen_random_bytes(12), 'hex'), p.operator_id, p.id, 'rent', s.id,
             (SELECT id FROM users WHERE phone = '+919000010005'), 650000, 'upi_direct',
             (SELECT id FROM operator_upi_ids WHERE operator_id = p.operator_id AND status = 'active' AND property_id IS NULL),
             'pending', now() + interval '7 days', now(), '412345678' || lpad((random() * 999)::int::text, 3, '0')
      FROM properties p, stays s JOIN beds b ON b.id = s.bed_id JOIN rooms r ON r.id = b.room_id
      WHERE p.name = '${PROPERTY.replace("'", "''")}' AND r.property_id = p.id AND s.move_out_date IS NULL
        AND NOT EXISTS (SELECT 1 FROM payment_orders o WHERE o.stay_id = s.id AND o.payment_method = 'upi_direct'
                        AND o.status IN ('created', 'pending'))
      ORDER BY s.id DESC LIMIT 1;`,
    },
  );
}

type Task = {
  name: string;
  before?: () => void;
  daily: boolean;
  steps: (page: Page, phone: boolean) => Locator[];
  goal: (page: Page) => Locator;
};

const TASKS: Task[] = [
  {
    // UPI PR 5: Received on a Pay by UPI payment is one tap from Today.
    name: "Received from Today",
    daily: true,
    before: seedUpiPayment,
    steps: (page) => [
      shown(
        page
          .locator('section[aria-labelledby="needs-you-now"]')
          .getByRole("button", { name: en("uo.received"), exact: true }),
      ),
    ],
    goal: (page) => page.locator("#needs-you-now"),
  },
  {
    name: "Record rent",
    daily: true,
    steps: (page) => [shown(page.getByRole("link", { name: en("today.recordRent"), exact: true }))],
    goal: (page) => page.locator("#record").getByRole("heading").first(),
  },
  {
    name: "Add expense",
    daily: true,
    steps: (page) => [shown(page.getByRole("link", { name: en("book.addExpense"), exact: true }))],
    goal: (page) => page.getByRole("heading", { level: 1 }),
  },
  {
    name: "This month's profit",
    daily: true,
    steps: (page, phone) => [
      shown(menu(page).getByRole("link", { name: en(phone ? "oc.nav.money" : "oc.nav.book") })),
    ],
    // Phones: Money's "So far this month"; from 768: Income & expenses' "Profit · This month".
    goal: (page) =>
      shown(
        page
          .getByText(en("money.soFar"), { exact: true })
          .or(page.getByText(`${en("book.profit")} · ${en("book.thisMonth")}`, { exact: true })),
      ),
  },
  {
    name: 'Find resident "Mahesh"',
    daily: true,
    steps: (page) => [shown(menu(page).getByRole("link", { name: en("oc.nav.residents") }))],
    goal: (page) => shown(page.locator("main").getByText(/\bMahesh\b/)),
  },
  {
    name: 'Pay staff "Ramu"',
    daily: false,
    steps: (page, phone) => [
      ...(phone ? [shown(menu(page).getByRole("link", { name: en("oc.nav.more") }))] : []),
      shown(
        (phone ? more(page) : menu(page)).getByRole("link", { name: en("oc.nav.staffLogins") }),
      ),
      shown(page.locator("main").getByRole("link", { name: /\bRamu\b/ })),
    ],
    goal: (page) => page.getByRole("heading", { name: en("staff.pay.title") }),
  },
  {
    name: "Plan & billing",
    daily: false,
    steps: (page, phone) => [
      ...(phone ? [shown(menu(page).getByRole("link", { name: en("oc.nav.more") }))] : []),
      shown((phone ? more(page) : menu(page)).getByRole("link", { name: en("oc.nav.billing") })),
    ],
    goal: (page) => page.getByRole("heading", { level: 1 }),
  },
];

type Result = { taps: number; visible: boolean; note: string };

// One owner login for both tests: a second code for the same number within a minute is refused.
let ownerPage: Page | undefined;
async function ownerLogin(browser: Browser): Promise<Page> {
  if (ownerPage) return ownerPage;
  const page = await person(browser);
  await loginWithOtp(page, WEB_URL, OWNER);
  await page.waitForURL(/\/owner/);
  await chooseProperty(page);
  ownerPage = page;
  return page;
}

async function run(page: Page, task: Task, phone: boolean): Promise<Result> {
  task.before?.();
  await page.goto(`${WEB_URL}/owner`);
  await settle(page);
  let taps = 0;
  let visible = true;
  const missed: string[] = [];
  // Built lazily: each step's locator is resolved on the page the previous tap opened.
  for (let i = 0; ; i++) {
    const steps = task.steps(page, phone);
    if (i >= steps.length) break;
    const step = steps[i]!;
    await step.waitFor({ state: "visible" });
    if (!(await onScreen(page, step))) {
      visible = false;
      missed.push(`tap ${i + 1} needed scrolling`);
    }
    await step.click();
    taps += 1;
    await settle(page);
  }
  const goal = task.goal(page);
  await goal.waitFor({ state: "visible" });
  if (!(await onScreen(page, goal))) {
    visible = false;
    missed.push("goal below the fold");
  }
  return { taps, visible, note: missed.join("; ") };
}

test("owner navigation check: taps from Today at 390, 768 and 1366", async ({ browser }) => {
  const page = await ownerLogin(browser);
  // Tablets start with the sidebar closed to icons (the default for a new browser).
  await page.context().clearCookies({ name: "nivasgo-owner-nav" });

  const results: Record<string, Record<number, Result>> = {};
  for (const size of SIZES) {
    await page.setViewportSize(size);
    for (const task of TASKS) {
      const r = await run(page, task, size.width < 768);
      (results[task.name] ??= {})[size.width] = r;
      console.log(`${task.name} @${size.width}: ${r.taps} taps, visible ${r.visible} ${r.note}`);
    }
  }

  const failures = TASKS.filter((task) => task.daily).flatMap((task) =>
    SIZES.filter((s) => results[task.name]![s.width]!.taps > MAX_DAILY_TAPS).map(
      (s) => `${task.name} at ${s.width}: ${results[task.name]![s.width]!.taps} taps`,
    ),
  );
  const cell = (r: Result) => `${r.taps} · ${r.visible ? "yes" : `no (${r.note})`}`;
  const lines = [
    "# Owner navigation check",
    "",
    `Run ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC against ${WEB_URL} as the seed owner of`,
    `${PROPERTY} (\`packages/e2e/shots/nav-check.shots.ts\`). Each cell: taps from Today · every tap target and`,
    "the goal visible without scrolling. A daily task taking more than 2 taps fails.",
    "",
    `| Task | Daily | ${SIZES.map((s) => `${s.width}×${s.height}`).join(" | ")} |`,
    `| ---- | ----- | ${SIZES.map(() => "---").join(" | ")} |`,
    ...TASKS.map(
      (task) =>
        `| ${task.name} | ${task.daily ? "yes" : "no"} | ${SIZES.map((s) => cell(results[task.name]![s.width]!)).join(" | ")} |`,
    ),
    "",
    failures.length
      ? `**FAILED:** ${failures.join("; ")}`
      : "**Passed:** every daily task takes 2 taps or fewer.",
    "",
  ];
  mkdirSync(outDir, { recursive: true });
  writeFileSync(`${outDir}NAV-CHECK.md`, lines.join("\n"));
  // The repo's format check covers docs/qa too: align the table the way Prettier does.
  try {
    execSync(`pnpm exec prettier --write "${outDir}NAV-CHECK.md"`, { stdio: "ignore" });
  } catch {
    console.log("NAV-CHECK.md written; run Prettier on it before committing.");
  }
  console.log(lines.join("\n"));
  if (failures.length)
    throw new Error(`Daily tasks over ${MAX_DAILY_TAPS} taps: ${failures.join("; ")}`);
});

async function shot(page: Page, name: string): Promise<void> {
  await settle(page);
  const w = page.viewportSize()?.width ?? 0;
  const file = `${outDir}${PREFIX}${name}-${w}.png`;
  mkdirSync(outDir, { recursive: true });
  // The window as a person sees it: the bottom bar and the sidebar stay where they are on screen.
  await page.screenshot({ path: file });
  console.log(`${name}-${w}: ${page.url()}`);
}

async function language(page: Page, lang: "en" | "te"): Promise<void> {
  await page.context().addCookies([
    { name: "nivasgo-locale", value: lang, url: WEB_URL },
    { name: "nivasgo-admin-locale", value: lang, url: ADMIN_URL },
  ]);
}

test("nav screenshots: owner (English and Telugu), warden, staff, admin", async ({ browser }) => {
  const owner = await ownerLogin(browser);
  for (const lang of ["en", "te"] as const) {
    await language(owner, lang);
    await owner.context().clearCookies({ name: "nivasgo-owner-nav" });
    // 360 too: the plan-limit line and the bottom bar in Telugu must not be cut.
    await owner.setViewportSize({ width: 360, height: 800 });
    await owner.goto(`${WEB_URL}/owner`);
    await shot(owner, `owner-today-${lang}`);
    await owner.setViewportSize(SIZES[0]);
    await owner.goto(`${WEB_URL}/owner`);
    await shot(owner, `owner-today-${lang}`);
    await owner.goto(`${WEB_URL}/owner/more`);
    await shot(owner, `owner-more-${lang}`);
    await owner.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await shot(owner, `owner-more-end-${lang}`);
    await owner.goto(`${WEB_URL}/owner/money`);
    await shot(owner, `owner-money-${lang}`);
    await owner.setViewportSize(SIZES[1]);
    await owner.goto(`${WEB_URL}/owner`);
    await shot(owner, `owner-today-icons-${lang}`);
    const toggle = owner.locator("nav[data-open] button[aria-expanded]");
    await toggle.click();
    await shot(owner, `owner-today-open-${lang}`);
    await toggle.click(); // back to icons, so the next run starts the same way
    await owner.setViewportSize(SIZES[2]);
    await owner.goto(`${WEB_URL}/owner`);
    await shot(owner, `owner-today-${lang}`);
    await owner.goto(`${WEB_URL}/owner/book`);
    await shot(owner, `owner-book-${lang}`);
  }
  await language(owner, "en");

  const warden = await person(browser);
  await loginWithOtp(warden, WEB_URL, WARDEN);
  await warden.waitForURL(/\/owner/);
  await chooseProperty(warden);
  await warden.setViewportSize(SIZES[0]);
  await warden.goto(`${WEB_URL}/owner`);
  await shot(warden, "warden-today-en");
  await warden.goto(`${WEB_URL}/owner/more`);
  await shot(warden, "warden-more-en");
  await warden.setViewportSize(SIZES[2]);
  await warden.goto(`${WEB_URL}/owner`);
  await shot(warden, "warden-today-en");

  const staff = await person(browser);
  await loginWithOtp(staff, WEB_URL, STAFF);
  await staff.waitForURL(/\/owner/);
  await staff.setViewportSize(SIZES[0]);
  await staff.goto(`${WEB_URL}/owner/beds`);
  await shot(staff, "staff-beds-en");
  await language(staff, "te");
  await staff.goto(`${WEB_URL}/owner/tasks`);
  await shot(staff, "staff-tasks-te");

  const admin = await person(browser);
  await loginWithOtp(admin, ADMIN_URL, ADMIN);
  await admin.waitForURL(/\/dashboard/);
  for (const lang of ["en", "te"] as const) {
    await language(admin, lang);
    await admin.setViewportSize(SIZES[0]);
    await admin.goto(`${ADMIN_URL}/dashboard`);
    await shot(admin, `admin-${lang}`);
    await admin.getByRole("button", { name: t(lang, "header.menu") }).click();
    await shot(admin, `admin-menu-${lang}`);
    await admin.setViewportSize(SIZES[1]);
    await admin.goto(`${ADMIN_URL}/dashboard`);
    await shot(admin, `admin-${lang}`);
    await admin.setViewportSize(SIZES[2]);
    await admin.goto(`${ADMIN_URL}/dashboard`);
    await shot(admin, `admin-${lang}`);
  }
});
