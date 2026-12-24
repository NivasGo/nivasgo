import { chromium } from "@playwright/test";
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 360, height: 640 }, deviceScaleFactor: 2 });
await p.goto("http://localhost:3200/search?city=hyderabad", { waitUntil: "networkidle" });
await p.screenshot({ path: process.argv[2], fullPage: false, type: "jpeg", quality: 60 });
await p.evaluate(() => window.scrollBy(0, 220));
await p.screenshot({ path: process.argv[3], type: "jpeg", quality: 60 });
await b.close();
