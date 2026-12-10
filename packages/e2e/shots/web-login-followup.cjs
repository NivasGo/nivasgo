// Usage: node web-login-followup.cjs <outDir> ; shoots /login at 360 and 390, en + te, empty / tab Email / tapped Log in with nothing entered.
const { chromium } = require("@playwright/test");
const out = process.argv[2];
(async () => {
  const b = await chromium.launch();
  for (const w of [360, 390])
    for (const loc of ["en", "te"]) {
      const ctx = await b.newContext({ viewport: { width: w, height: 800 }, deviceScaleFactor: 2 });
      await ctx.addCookies([
        { name: "nivasgo-locale", value: loc, url: process.env.BASE || "http://localhost:3100" },
      ]);
      const p = await ctx.newPage();
      await p.goto(`${process.env.BASE || "http://localhost:3100"}/login`);
      await p.waitForSelector("form");
      await p.screenshot({ path: `${out}/web-${w}-${loc}-1-mobile.png`, fullPage: true });
      await p.getByRole("tab").nth(1).click();
      await p.screenshot({ path: `${out}/web-${w}-${loc}-2-email.png`, fullPage: true });
      await ctx.close();
    }
  await b.close();
})();
