import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { generate } from "otplib";
import {
  bootstrapAccount,
  ADMIN_URL,
  SEED_OWNER_PHONE,
  WEB_URL,
  clearRateLimits,
  randomPhone,
} from "../stack";
import { en, logIn, useEnglish } from "./helpers";

// The UI fits the screen it is opened on (docs/design/README.md, "Responsive sizing"): every main screen at
// ten real screen sizes, phones to a 1080p monitor, including laptops at Windows 125-150% scaling
// (1280x720, 1366x768, 1536x864 CSS px). Fails on horizontal scrolling, text below 13px, a heading above
// 64px, tap targets under 44px on phones, a hero taller than 70% of a laptop screen, and a header nav that
// wraps instead of switching to the menu button.

// Every test here stands alone (its own browser contexts), and this file is about half of the suite's time: in
// parallel mode CI's three shards (`--shard=i/3`) split its tests instead of one shard taking the whole file.
// The config's single worker still runs them one after another.
test.describe.configure({ mode: "parallel" });

type Size = { width: number; height: number; kind: "phone" | "tablet" | "laptop" };
const SIZES: Size[] = [
  { width: 360, height: 800, kind: "phone" },
  { width: 390, height: 844, kind: "phone" },
  { width: 412, height: 915, kind: "phone" },
  { width: 768, height: 1024, kind: "tablet" },
  { width: 1024, height: 768, kind: "tablet" },
  { width: 1280, height: 720, kind: "laptop" },
  { width: 1366, height: 768, kind: "laptop" },
  { width: 1536, height: 864, kind: "laptop" },
  { width: 1440, height: 900, kind: "laptop" },
  { width: 1920, height: 1080, kind: "laptop" },
];
const label = (s: Size) => `${s.width}x${s.height}`;

const opened: BrowserContext[] = [];
test.afterEach(async () => {
  await Promise.all(opened.splice(0).map((c) => c.close()));
});

async function newPage(browser: Browser, size: Size): Promise<Page> {
  const context = await browser.newContext({
    viewport: { width: size.width, height: size.height },
    isMobile: size.kind === "phone",
    hasTouch: size.kind !== "laptop",
  });
  opened.push(context);
  await useEnglish(context);
  return context.newPage();
}

/** Everything wrong with the layout of the current page at this size, as readable lines (empty = fine). */
async function audit(page: Page, size: Size): Promise<string[]> {
  // Capped: a page with the Turnstile check (contact, grievance, app waitlist) never goes network-idle, and
  // waiting the full test timeout at each of the ten sizes ran out of time.
  await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => undefined);
  await page.evaluate(() => document.fonts.ready);
  return page.evaluate(
    ({ phone, laptop }) => {
      const out: string[] = [];
      const name = (el: Element) => {
        const text = (el.getAttribute("aria-label") ?? el.textContent ?? "")
          .trim()
          .replace(/\s+/g, " ");
        return `<${el.tagName.toLowerCase()}> "${text.slice(0, 40)}"`;
      };
      const shown = (el: Element) => {
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        return (
          r.width > 1 &&
          r.height > 1 &&
          cs.visibility !== "hidden" &&
          cs.opacity !== "0" &&
          !el.closest("dialog:not([open]), [hidden], [aria-hidden=true]")
        );
      };

      // 1. No horizontal scrolling: name the element that sticks out furthest.
      const root = document.documentElement;
      if (root.scrollWidth > root.clientWidth + 1) {
        let worst: Element | null = null;
        let right = root.clientWidth;
        for (const el of document.body.querySelectorAll("*")) {
          const r = el.getBoundingClientRect();
          if (r.right > right + 1 && shown(el)) [worst, right] = [el, r.right];
        }
        out.push(
          `horizontal scroll: page is ${root.scrollWidth}px wide in a ${root.clientWidth}px window` +
            (worst ? `; widest: ${name(worst)} ends at ${Math.round(right)}px` : ""),
        );
      }

      // 2. Text sizes: never below 13px, never above 64px.
      for (const el of document.body.querySelectorAll("*")) {
        const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent?.trim());
        if (!own || !shown(el)) continue;
        const px = parseFloat(getComputedStyle(el).fontSize);
        if (px < 12.99) out.push(`text ${px}px (min 13): ${name(el)}`);
        if (px > 64.01) out.push(`text ${px}px (max 64): ${name(el)}`);
      }

      // 3. Tap targets on phones: 44x44. Links inside a sentence are exempt (WCAG 2.5.8 inline);
      //    a checkbox counts by its label row.
      if (phone) {
        const targets = document.body.querySelectorAll(
          "a[href], button, select, textarea, input:not([type=hidden]), summary, [role=button], [role=radio], [role=tab]",
        );
        for (const el of targets) {
          if (!shown(el)) continue;
          // A link inside a sentence (text right next to it) is exempt.
          const parent = el.parentElement;
          const inSentence =
            el.tagName === "A" &&
            (!!el.closest("p") ||
              [...(parent?.childNodes ?? [])].some(
                (n) => n.nodeType === 3 && n.textContent?.trim(),
              ));
          if (inSentence) continue;
          let box = el.getBoundingClientRect();
          // A form control counts by the label box around it (a tap anywhere there focuses it).
          const label = el.closest("label");
          if (label && el.tagName !== "A" && el.tagName !== "BUTTON")
            box = label.getBoundingClientRect();
          // A field inside its box (label above, value below) counts by the whole box: a tap anywhere there focuses it.
          const fieldBox = el.closest(".field-box, .field-seg");
          if (fieldBox && el.tagName !== "A" && el.tagName !== "BUTTON")
            box = fieldBox.getBoundingClientRect();
          // A chip or small button keeps a small look and gets its 44px tap area from a ::before layer (docs/design/README.md).
          const pseudo = getComputedStyle(el.closest(".filter-chip") ?? el, "::before");
          if (pseudo.position === "absolute" && pseudo.content !== "none") {
            const h = parseFloat(pseudo.height) || 0;
            const w = parseFloat(pseudo.width) || 0;
            box = new DOMRect(box.x, box.y, Math.max(box.width, w), Math.max(box.height, h));
          }
          const type = el.getAttribute("type");
          if ((type === "checkbox" || type === "radio") && !label && el.parentElement)
            box = el.parentElement.getBoundingClientRect();
          // A stretched link (::after over its card) counts by the card.
          if (
            getComputedStyle(el, "::after").position === "absolute" &&
            el instanceof HTMLElement
          ) {
            const card = el.offsetParent;
            if (card) box = card.getBoundingClientRect();
          }
          if (box.height < 43.5 || box.width < 43.5)
            out.push(
              `tap target ${Math.round(box.width)}x${Math.round(box.height)} (min 44): ${name(el)}`,
            );
        }
      }

      // 4. The hero leaves room for the next section on laptops: at most 70% of the screen.
      const hero = document.querySelector("[data-hero]");
      if (laptop && hero) {
        const h = hero.getBoundingClientRect().height;
        if (h > 0.7 * window.innerHeight)
          out.push(`hero ${Math.round(h)}px is over 70% of a ${window.innerHeight}px screen`);
      }

      // 5. The header nav stays on one line (narrower screens get the menu button instead).
      const header = document.querySelector("header");
      const nav = header?.querySelector("nav");
      if (nav && shown(nav)) {
        const tops = new Set(
          [...nav.querySelectorAll("a")]
            .filter(shown)
            .map((a) => Math.round(a.getBoundingClientRect().top)),
        );
        if (tops.size > 1) out.push(`header nav wraps onto ${tops.size} lines`);
      }
      const row = header?.firstElementChild?.nextElementSibling ?? header?.firstElementChild;
      if (header && header.scrollWidth > header.clientWidth + 1)
        out.push(
          `header overflows: ${header.scrollWidth}px in ${header.clientWidth}px (${row ? name(row) : ""})`,
        );

      return [...new Set(out)].slice(0, 20);
    },
    { phone: size.kind === "phone", laptop: size.kind === "laptop" },
  );
}

/** Opens each size in turn (a fresh window for public pages; one resized window when logged in). */
async function checkAll(
  open: (page: Page) => Promise<void>,
  page: (size: Size) => Promise<Page>,
  sizes: Size[] = SIZES,
): Promise<void> {
  const problems: string[] = [];
  for (const size of sizes) {
    const p = await page(size);
    await p.setViewportSize({ width: size.width, height: size.height });
    await open(p);
    for (const line of await audit(p, size)) problems.push(`${label(size)}  ${line}`);
  }
  expect(problems, problems.join("\n")).toEqual([]);
}

const publicPages: { name: string; open: (page: Page) => Promise<void> }[] = [
  {
    name: "home",
    open: async (p) => {
      await p.goto(`${WEB_URL}/`);
      await expect(p.locator("[data-hero]")).toBeVisible();
    },
  },
  {
    name: "search",
    open: async (p) => {
      await p.goto(`${WEB_URL}/search?city=hyderabad&q=Gachibowli`);
      await expect(p.locator('a[href^="/listing/"]').first()).toBeVisible();
    },
  },
  {
    name: "listing",
    open: async (p) => {
      await p.goto(`${WEB_URL}/search?city=hyderabad&q=Gachibowli`);
      const href = await p.locator('a[href^="/listing/"]').first().getAttribute("href");
      await p.goto(`${WEB_URL}${href}`);
      await expect(p.getByRole("heading", { level: 1 })).toBeVisible();
    },
  },
  {
    name: "log in",
    open: async (p) => {
      await p.goto(`${WEB_URL}/login`);
      await expect(p.getByLabel(en("auth.emailLabel"))).toBeVisible();
    },
  },
  {
    name: "sign up",
    open: async (p) => {
      await p.goto(`${WEB_URL}/signup`);
      await expect(p.getByRole("heading", { level: 1 })).toBeVisible();
    },
  },
  {
    name: "help centre",
    open: async (p) => {
      await p.goto(`${WEB_URL}/help`);
      await expect(p.getByRole("heading", { level: 1 })).toBeVisible();
    },
  },
  {
    name: "help article",
    open: async (p) => {
      await p.goto(`${WEB_URL}/help/booking-amount`);
      await expect(p.getByRole("heading", { level: 1 })).toBeVisible();
    },
  },
  {
    name: "safety",
    open: async (p) => {
      await p.goto(`${WEB_URL}/safety`);
      await expect(p.getByRole("heading", { level: 1 })).toBeVisible();
    },
  },
  {
    name: "for property owners",
    open: async (p) => {
      await p.goto(`${WEB_URL}/owners`);
      await expect(p.getByRole("heading", { level: 1 })).toBeVisible();
    },
  },
  {
    name: "pricing",
    open: async (p) => {
      await p.goto(`${WEB_URL}/owners/pricing`);
      await expect(p.getByRole("heading", { level: 1 })).toBeVisible();
    },
  },
  {
    name: "owner app",
    open: async (p) => {
      await p.goto(`${WEB_URL}/app`);
      await expect(p.getByRole("heading", { level: 1 })).toBeVisible();
    },
  },
  {
    name: "terms",
    open: async (p) => {
      await p.goto(`${WEB_URL}/legal/terms`);
      await expect(p.getByRole("heading", { level: 1 })).toBeVisible();
    },
  },
  {
    name: "grievance officer",
    open: async (p) => {
      await p.goto(`${WEB_URL}/legal/grievance`);
      await expect(p.getByRole("heading", { level: 1 })).toBeVisible();
    },
  },
  {
    name: "transparency report",
    open: async (p) => {
      await p.goto(`${WEB_URL}/transparency`);
      await expect(p.getByRole("heading", { level: 1 })).toBeVisible();
    },
  },
  {
    name: "contact us",
    open: async (p) => {
      await p.goto(`${WEB_URL}/contact`);
      await expect(p.getByRole("heading", { level: 1 })).toBeVisible();
    },
  },
  {
    name: "404",
    open: async (p) => {
      await p.goto(`${WEB_URL}/no-such-page`);
      await expect(p.getByRole("heading", { level: 1 })).toBeVisible();
    },
  },
];

// One test per page and size (a fresh window each): CI's shards split tests by count, so many short tests spread
// this file evenly over the three shards.
for (const screen of publicPages) {
  for (const size of SIZES) {
    test(`${screen.name} fits ${label(size)}`, async ({ browser }) => {
      await checkAll(screen.open, (s) => newPage(browser, s), [size]);
    });
  }
}

test("home: at 1366x768 the search card and the trust strip are above the fold", async ({
  browser,
}) => {
  const page = await newPage(browser, SIZES[6]!);
  await page.goto(`${WEB_URL}/`);
  await expect(page.locator("[data-trust]")).toBeVisible();
  for (const part of ["[data-home-search]", "[data-trust]"]) {
    const box = (await page.locator(part).boundingBox())!;
    expect(box.y + box.height, `${part} bottom`).toBeLessThanOrEqual(768);
  }
});

test("owner dashboard fits every screen size", async ({ browser }) => {
  clearRateLimits();
  const page = await newPage(browser, SIZES[6]!);
  await logIn(page, WEB_URL, SEED_OWNER_PHONE);
  await page.waitForURL((u) => !u.pathname.endsWith("/login"));
  await checkAll(
    async (p) => {
      await p.goto(`${WEB_URL}/owner`);
      await expect(p.getByRole("heading", { level: 1 })).toBeVisible();
    },
    async () => page,
  );
});

test("admin console fits every screen size", async ({ browser }) => {
  const phone = randomPhone();
  bootstrapAccount("--admin", "--owner", "Layout Admin", "--phone", phone, "--language", "en");
  const page = await newPage(browser, SIZES[6]!);
  await logIn(page, ADMIN_URL, phone);
  await page.getByRole("button", { name: en("mfa.start") }).click();
  const secret = (await page.locator("code").first().innerText()).replace(/\s/g, "");
  await page.getByLabel(en("login.code")).fill(await generate({ secret }));
  await page.getByRole("button", { name: en("mfa.continue") }).click();
  await expect(page).toHaveURL(`${ADMIN_URL}/dashboard`);
  await checkAll(
    async (p) => {
      await p.goto(`${ADMIN_URL}/dashboard`);
      await expect(p.getByRole("heading", { level: 1 })).toBeVisible();
    },
    async () => page,
  );
});
