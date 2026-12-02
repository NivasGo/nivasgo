import type { PaymentStart } from "@nivasgo/api-client";

type RazorpayOptions = {
  key: string;
  order_id: string;
  amount: number;
  currency: string;
  name: string;
  description: string;
  handler: () => void;
  modal: { ondismiss: () => void };
};
type GatewayWindow = Window & {
  Razorpay?: new (o: RazorpayOptions) => { open: () => void };
  Cashfree?: (o: { mode: string }) => {
    checkout: (o: { paymentSessionId: string; redirectTarget: string }) => Promise<unknown>;
  };
};

// Gateway browser SDKs (loaded only when someone pays; nothing else on the page talks to them).
const SDK = {
  razorpay: "https://checkout.razorpay.com/v1/checkout.js",
  cashfree: "https://sdk.cashfree.com/js/v3/cashfree.js",
} as const;

function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[src="${src}"]`)) return resolve();
    const s = document.createElement("script");
    s.src = src;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error("sdk"));
    document.head.appendChild(s);
  });
}

/**
 * Opens the gateway for a started payment: Razorpay's payment sheet, Cashfree's hosted page, or the
 * simulated page in development. `go` navigates (router.push on the site, location.assign in the app's
 * in-app browser). Afterwards the payer lands on /payment/<reference>, which waits for the gateway's
 * confirmation (the webhook). Resolves "dismissed" when the payer closed the sheet, "error" when the
 * gateway's script could not load.
 */
export function openGateway(
  p: PaymentStart,
  go: (path: string) => void,
): Promise<"opened" | "dismissed" | "error"> {
  return new Promise((resolve) => {
    const done = `/payment/${p.reference}`;
    const g = p.gateway;
    const w = window as GatewayWindow;
    if (p.provider === "simulated") {
      go(new URL(String(g.url)).pathname);
      return resolve("opened");
    }
    if (p.provider === "razorpay") {
      void loadScript(SDK.razorpay)
        .then(() => {
          if (!w.Razorpay) throw new Error("sdk");
          new w.Razorpay({
            key: String(g.key_id),
            order_id: String(g.order_id),
            amount: Number(g.amount_paise),
            currency: String(g.currency),
            name: "NivasGo",
            description: String(g.description),
            handler: () => {
              go(done);
              resolve("opened");
            },
            modal: { ondismiss: () => resolve("dismissed") },
          }).open();
        })
        .catch(() => resolve("error"));
      return;
    }
    void loadScript(SDK.cashfree)
      .then(() => {
        if (!w.Cashfree) throw new Error("sdk");
        // Cashfree returns to /payment/<reference> (return_url set by the API).
        return w.Cashfree({ mode: String(g.mode) }).checkout({
          paymentSessionId: String(g.payment_session_id),
          redirectTarget: "_self",
        });
      })
      .then(() => resolve("opened"))
      .catch(() => resolve("error"));
  });
}
