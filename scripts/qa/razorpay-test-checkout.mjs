// QA only, Razorpay TEST mode: pays (or fails) one order in a headless browser through Razorpay's own checkout,
// using its test netbanking bank page (Success / Failure). Used by the infra.yml task qa-razorpay-proof with the
// orders apps/api/scripts/qa_razorpay_proof.py made (docs/runbooks/razorpay-test-mode.md).
//   RAZORPAY_KEY_ID=rzp_test_… node scripts/qa/razorpay-test-checkout.mjs <order_id> <success|failure>
// The key id comes from the environment and is never printed. Prints one line: the result.
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { chromium } = createRequire(path.join(root, "packages/e2e/package.json"))(
  "@playwright/test",
);
const key = process.env.RAZORPAY_KEY_ID ?? "";
const [order, outcome] = process.argv.slice(2);
if (!key.startsWith("rzp_test_")) throw new Error("RAZORPAY_KEY_ID must be a test key (rzp_test_)");
if (!/^order_[A-Za-z0-9]+$/.test(order ?? "") || !["success", "failure"].includes(outcome))
  throw new Error("usage: razorpay-test-checkout.mjs <order_id> <success|failure>");

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  // A blank page on a made-up origin that only loads Razorpay's checkout for this order.
  await page.route("https://checkout-proof.invalid/", (r) =>
    r.fulfill({
      contentType: "text/html",
      body: `<!doctype html><script src="https://checkout.razorpay.com/v1/checkout.js"></script><script>
        window.result = null;
        const rzp = new Razorpay({ key: ${JSON.stringify(key)}, order_id: ${JSON.stringify(order)},
          name: "NivasGo QA proof", prefill: { contact: "9000012345", email: "qa-proof@nivasgo.com" },
          handler: (r) => { window.result = { ok: true, payment: r.razorpay_payment_id }; } });
        rzp.on("payment.failed", (r) => { window.result = { ok: false, reason: r.error.reason }; });
        rzp.open();</script>`,
    }),
  );
  await page.goto("https://checkout-proof.invalid/");
  const frame = page.frameLocator("iframe.razorpay-checkout-frame");
  await frame.getByText("Netbanking", { exact: true }).first().click();
  const bankPage = page.context().waitForEvent("page", { timeout: 60_000 });
  await frame.getByText("HDFC Bank", { exact: true }).first().click(); // starts the payment; the test bank opens
  const bank = await bankPage;
  await bank.waitForLoadState();
  await bank
    .getByRole("button", { name: outcome === "success" ? /success/i : /failure/i })
    .first()
    .click();
  let result = null;
  for (let i = 0; i < 60 && !result; i++) {
    await page.waitForTimeout(1000);
    result = await page.evaluate(() => window.result);
  }
  console.log(
    `checkout ${order}: ${result ? (result.ok ? "paid" : `failed (${result.reason})`) : "no result"}`,
  );
  if (!result || result.ok !== (outcome === "success")) process.exitCode = 1;
} finally {
  await browser.close();
}
