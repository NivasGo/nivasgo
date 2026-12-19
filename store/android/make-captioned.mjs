// Builds the captioned Play screenshots (1080x1920) from screenshots/raw/<lang>/*.png.
// Run: node store/android/make-captioned.mjs   (needs Playwright from packages/e2e)
import { createRequire } from "node:module";
import { readFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(join(here, "../../packages/e2e/package.json"));
const { chromium } = require("@playwright/test");

const NAVY = "#0b2239";
const CAPTIONS = {
  en: [
    "Find a bed that is really available",
    "See the room, the rent and the rules",
    "Request to book in one tap",
    "Pay by UPI, straight to the owner",
    "Owners see what needs them today",
    "Confirm each payment as Received",
    "Every resident and bed in one place",
  ],
  te: [
    "నిజంగా అందుబాటులో ఉన్న బెడ్ కనుగొనండి",
    "గది, అద్దె, నియమాలు చూడండి",
    "ఒక్క ట్యాప్‌తో బుక్ చేయమని అడగండి",
    "UPI ద్వారా నేరుగా యజమానికి చెల్లించండి",
    "ఈ రోజు మీ దృష్టి కావాల్సినవి చూడండి",
    "ప్రతి చెల్లింపును అందింది అని నిర్ధారించండి",
    "ప్రతి నివాసి, బెడ్ ఒకే చోట",
  ],
  hi: [
    "सच में उपलब्ध बिस्तर खोजें",
    "कमरा, किराया और नियम देखें",
    "एक टैप में बुकिंग का अनुरोध करें",
    "UPI से सीधे मालिक को भुगतान करें",
    "मालिक आज की ज़रूरी बातें देखें",
    "हर भुगतान को मिला हुआ चिह्नित करें",
    "हर निवासी और बेड एक जगह",
  ],
};
const FILES = [
  "01-search",
  "02-listing",
  "03-request",
  "04-pay-upi",
  "05-owner-today",
  "06-owner-payments",
  "07-owner-residents",
];

const font = pathToFileURL(
  join(here, "../../packages/ui-tokens/brand/font/InstrumentSans[wdth,wght].ttf"),
).href;
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1080, height: 1920 } });
for (const [lang, lines] of Object.entries(CAPTIONS)) {
  mkdirSync(join(here, "captioned", lang), { recursive: true });
  for (let i = 0; i < FILES.length; i++) {
    const img =
      "data:image/png;base64," +
      readFileSync(join(here, "screenshots/raw", lang, FILES[i] + ".png")).toString("base64");
    await page.setContent(`<style>
      @font-face{font-family:IS;src:url("${font}");font-weight:100 900}
      html,body{margin:0;width:1080px;height:1920px;background:${NAVY};overflow:hidden}
      .cap{height:330px;display:flex;align-items:center;justify-content:center;text-align:center;padding:0 70px;box-sizing:border-box;
        font:700 64px/1.35 IS,"Nirmala UI","Noto Sans Telugu","Noto Sans Devanagari",sans-serif;color:#fff}
      .shot{position:absolute;left:100px;top:360px;width:880px;height:1566px;border-radius:44px 44px 0 0;overflow:hidden;background:#fff}
      .shot img{width:880px;display:block}
    </style><div class="cap">${lines[i]}</div><div class="shot"><img src="${img}"></div>`);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({
      path: join(
        here,
        "captioned",
        lang,
        `${String(i + 1).padStart(2, "0")}-${FILES[i].slice(3)}.png`,
      ),
    });
  }
}
await browser.close();
console.log("done");
