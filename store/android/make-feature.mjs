// Builds the Play feature graphics (1024x500): brand navy, the white lockup, one line, and one plain phone showing the
// app in that language (the search screen, cropped by the edge of the graphic; no device frame, no claims, no numbers).
// Run: node store/android/make-feature.mjs   (needs Playwright from packages/e2e, and screenshots/raw/<lang>/01-search.png)
import { createRequire } from "node:module";
import { readFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(join(here, "../../packages/e2e/package.json"));
const { chromium } = require("@playwright/test");

const INK = "#0E2236"; // the brand navy (packages/ui-tokens "ink")
const LINES = {
  en: "Verified PGs and hostels with real availability",
  te: "నిజమైన అందుబాటుతో ధృవీకరించిన PGలు, హాస్టళ్లు",
  hi: "असली उपलब्धता के साथ सत्यापित PG और हॉस्टल",
};
const brand = join(here, "../../packages/ui-tokens/brand");
const lockup =
  "data:image/svg+xml;base64," + readFileSync(join(brand, "lockup-white.svg")).toString("base64");
const font = pathToFileURL(join(brand, "font/InstrumentSans[wdth,wght].ttf")).href;

mkdirSync(join(here, "feature"), { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1024, height: 500 } });
for (const [lang, line] of Object.entries(LINES)) {
  const raw = join(here, "screenshots/raw", lang, "01-search.png");
  const phone = existsSync(raw)
    ? `<img class="phone" src="data:image/png;base64,${readFileSync(raw).toString("base64")}">`
    : "";
  await page.setContent(`<style>
    @font-face{font-family:IS;src:url("${font}");font-weight:100 900}
    html,body{margin:0;width:1024px;height:500px;background:${INK};overflow:hidden;position:relative}
    .lock{position:absolute;left:64px;top:64px;height:48px}
    .line{position:absolute;left:64px;top:150px;width:580px;color:#fff;font:700 52px/1.25 IS,"Nirmala UI","Noto Sans Telugu","Noto Sans Devanagari",sans-serif}
    .phone{position:absolute;left:712px;top:56px;width:250px;border-radius:30px 30px 0 0;display:block}
  </style><img class="lock" src="${lockup}"><div class="line">${line}</div>${phone}`);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: join(here, "feature", `${lang}.png`) });
}
await browser.close();
console.log("done");
