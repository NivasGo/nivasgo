import { payBookingAmount, problemCode, type Client } from "@nivasgo/api-client";
import { router } from "expo-router";
import * as WebBrowser from "expo-web-browser";

const WEB_URL = process.env.EXPO_PUBLIC_WEB_URL ?? "";

/**
 * Pay the booking amount from the app (docs/adr/0024). The API creates the order (split settlement to the
 * PG, ADR 0019); the gateway's own page opens in an in-app browser on the web's checkout page. The gateway
 * values (no secrets, no personal data) travel in the URL fragment, which browsers never send to a server.
 * When the payer is done, the web's return page hands back to the app (nivasgo://payment/<reference>), and
 * the app's payment screen waits for the gateway's confirmation (the webhook), never trusting the browser.
 */
export async function payBooking(
  withAuth: <T>(fn: (c: Client) => Promise<T & { error?: unknown }>) => Promise<T | null>,
  bookingId: string,
): Promise<string | null> {
  const r = await withAuth((client) =>
    payBookingAmount({ client, path: { booking_id: bookingId } }),
  );
  if (!r) return "unauthenticated";
  if (!r.data) return problemCode(r.error);
  if (!WEB_URL) return "payments_unavailable";
  const p = r.data;
  const url =
    p.provider === "simulated"
      ? `${WEB_URL}${String(p.gateway.url).replace(/^https?:\/\/[^/]+/, "")}`
      : `${WEB_URL}/payment/${p.reference}/checkout#p=${encodeURIComponent(JSON.stringify(p))}`;
  await WebBrowser.openAuthSessionAsync(url, "nivasgo://payment");
  router.push(`/payment/${p.reference}`);
  return null;
}
