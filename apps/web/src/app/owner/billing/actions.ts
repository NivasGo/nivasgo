"use server";

import { chooseMyPlan, payMyInvoice, problemCode, setMyAutopay } from "@nivasgo/api-client";
import { WEB_SESSION, currentUser, sessionClient } from "@nivasgo/web-session";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

/**
 * Plan & billing actions (docs/adr/0031). The API checks plan.manage (owners only) for the owner's own
 * operator; the page shows the outcome from `?done=` or `?error=`.
 */
async function client() {
  if (!(await currentUser(WEB_SESSION))) redirect("/owner/login?next=/owner/billing");
  return sessionClient(WEB_SESSION);
}

const headers = (operatorId: string) => (operatorId ? { "x-operator-id": operatorId } : undefined);
const str = (f: FormData, name: string) => String(f.get(name) ?? "").trim();

function done(result: { error?: unknown }, ok: string): never {
  revalidatePath("/owner/billing");
  redirect(
    result.error
      ? `/owner/billing?error=${problemCode(result.error)}`
      : `/owner/billing?done=${ok}#plan`,
  );
}

export async function choosePlanAction(operatorId: string, f: FormData): Promise<void> {
  const r = await chooseMyPlan({
    client: await client(),
    headers: headers(operatorId),
    body: {
      plan_key: str(f, "plan_key"),
      cycle: str(f, "cycle") === "annual" ? "annual" : "monthly",
      promo_code: str(f, "promo_code") || null,
    },
  });
  done(r, r.data?.change ?? "same");
}

export async function setAutopayAction(operatorId: string, f: FormData): Promise<void> {
  const m = str(f, "method");
  const r = await setMyAutopay({
    client: await client(),
    headers: headers(operatorId),
    body: { method: m === "upi_autopay" || m === "card" ? m : "off" },
  });
  done(r, "autopay");
}

export async function payInvoiceAction(operatorId: string, invoiceId: string): Promise<void> {
  const r = await payMyInvoice({
    client: await client(),
    headers: headers(operatorId),
    path: { invoice_id: invoiceId },
    body: { method: "upi" },
  });
  done(r, "paid");
}
