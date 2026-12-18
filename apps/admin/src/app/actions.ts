"use server";

import {
  closeSupportTicket,
  adminCancelBooking,
  approvePaymentAccountChange,
  createGatewayRule,
  endGatewayRule,
  cancelPaymentAccountChange,
  clearRefundEscalation,
  approvePhoto,
  closeDataRequest,
  findUser,
  problemCode,
  refundPayment,
  recordDataRequest,
  rejectDocument,
  rejectPhoto,
  reinstateListing,
  resolveDispute,
  runReconciliation,
  sendTestMessage,
  setFeatureFlag,
  setPaymentAccount,
  setPlatformFee,
  setBookingUpi,
  setUserActive,
  suspendListing,
  upiIdDoesNotMatch,
  upiIdMatches,
  verifyDocument,
} from "@nivasgo/api-client";
import { RULE_REASONS, type RuleReason } from "@nivasgo/i18n";
import { ADMIN_SESSION, sessionClient } from "@nivasgo/web-session";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { parsePerson } from "@/lib/person";

/**
 * Console actions. Each one calls the API with the admin's session (which checks the role, TOTP and
 * writes the audit row), then reloads the page; a failure comes back as `?error=<code>`, shown in
 * the page's language.
 */
async function run(path: string, call: () => Promise<{ error?: unknown }>): Promise<void> {
  const { error } = await call();
  if (error) redirect(`${path}${path.includes("?") ? "&" : "?"}error=${problemCode(error)}`);
  revalidatePath(path.split("?")[0] ?? path);
}

const client = () => sessionClient(ADMIN_SESSION);
const text = (f: FormData, name = "reason") => String(f.get(name) ?? "").trim();

export async function verifyDocumentAction(id: string): Promise<void> {
  await run("/verification", async () =>
    verifyDocument({ client: await client(), path: { document_id: id } }),
  );
}

export async function rejectDocumentAction(id: string, f: FormData): Promise<void> {
  await run("/verification", async () =>
    rejectDocument({
      client: await client(),
      path: { document_id: id },
      body: { reason: text(f) },
    }),
  );
}

/** NivasGo's check of an owner's UPI ID: the UPI name matches their details (the API audits it). */
export async function upiMatchesAction(id: string): Promise<void> {
  await run("/verification?state=upi", async () =>
    upiIdMatches({ client: await client(), path: { upi_id_row: id } }),
  );
}

/** The UPI name does not match: the owner is told why (the reason is required). */
export async function upiDoesNotMatchAction(id: string, f: FormData): Promise<void> {
  await run("/verification?state=upi", async () =>
    upiIdDoesNotMatch({
      client: await client(),
      path: { upi_id_row: id },
      body: { reason: text(f) },
    }),
  );
}

/** Allow booking amounts by UPI for an operator before the track record (or take the allowance back). */
export async function bookingUpiAction(
  operatorId: string,
  allowed: boolean,
  f: FormData,
): Promise<void> {
  await run("/finance?view=accounts", async () =>
    setBookingUpi({
      client: await client(),
      path: { operator_id: operatorId },
      body: { allowed, reason: text(f) },
    }),
  );
}

export async function approvePhotoAction(id: string): Promise<void> {
  await run("/photos", async () =>
    approvePhoto({ client: await client(), path: { photo_id: id } }),
  );
}

export async function rejectPhotoAction(id: string, f: FormData): Promise<void> {
  await run("/photos", async () =>
    rejectPhoto({ client: await client(), path: { photo_id: id }, body: { reason: text(f) } }),
  );
}

export async function suspendListingAction(id: string, back: string, f: FormData): Promise<void> {
  await run(back, async () =>
    suspendListing({
      client: await client(),
      path: { property_id: id },
      body: { reason: text(f) },
    }),
  );
}

export async function reinstateListingAction(id: string, back: string): Promise<void> {
  await run(back, async () =>
    reinstateListing({ client: await client(), path: { property_id: id } }),
  );
}

export async function cancelBookingAction(id: string, back: string, f: FormData): Promise<void> {
  await run(back, async () =>
    adminCancelBooking({
      client: await client(),
      path: { booking_id: id },
      body: { reason: text(f) },
    }),
  );
}

export async function resolveDisputeAction(id: string, f: FormData): Promise<void> {
  await run("/bookings?view=disputes", async () =>
    resolveDispute({
      client: await client(),
      path: { dispute_id: id },
      body: { resolution: text(f, "resolution") },
    }),
  );
}

/** Support clears an overdue UPI refund (checked with the owner and the tenant): booking amounts by UPI may return. */
export async function clearRefundEscalationAction(id: string, f: FormData): Promise<void> {
  await run("/bookings?view=refunds", async () =>
    clearRefundEscalation({
      client: await client(),
      path: { escalation_id: id },
      body: { reason: text(f) },
    }),
  );
}

export async function closeTicketAction(id: string, f: FormData): Promise<void> {
  await run("/support", async () =>
    closeSupportTicket({
      client: await client(),
      path: { ticket_id: id },
      body: { note: text(f, "note") },
    }),
  );
}

export async function reconcileAction(): Promise<void> {
  await run("/finance", async () => runReconciliation({ client: await client() }));
}

export async function refundAction(reference: string, f: FormData): Promise<void> {
  await run("/finance", async () =>
    refundPayment({ client: await client(), path: { reference }, body: { reason: text(f) } }),
  );
}

export async function setAccountAction(operatorId: string, f: FormData): Promise<void> {
  const provider = text(f, "provider") === "cashfree" ? "cashfree" : "razorpay";
  const status = text(f, "status");
  const last4 = text(f, "bank_last4");
  await run("/finance?view=accounts", async () =>
    setPaymentAccount({
      client: await client(),
      path: { operator_id: operatorId },
      body: {
        provider,
        provider_account_id: text(f, "provider_account_id"),
        status: status === "active" || status === "suspended" ? status : "pending",
        bank_last4: last4 || null,
      },
    }),
  );
}

/** A second admin approves a waiting account change (403 second_admin_required for the admin who asked). */
export async function approveAccountChangeAction(changeId: string): Promise<void> {
  // `change` puts a refusal (e.g. the admin who asked can't approve) next to that change, not at the page top.
  await run(`/finance?view=accounts&change=${encodeURIComponent(changeId)}`, async () =>
    approvePaymentAccountChange({ client: await client(), path: { change_id: changeId } }),
  );
}

/** Cancel a waiting account change; the current account stays. */
export async function cancelAccountChangeAction(changeId: string): Promise<void> {
  await run("/finance?view=accounts", async () =>
    cancelPaymentAccountChange({ client: await client(), path: { change_id: changeId } }),
  );
}

const PURPOSES = ["booking_amount", "rent", "deposit"] as const;

/**
 * Add an online payment rule (design 8). `where` is "all", "city:<slug>" or "op:<operator id>"; the reason is
 * required and shown to owners. The API audit-logs it and refuses a second active rule for the same scope.
 */
export async function addGatewayRuleAction(f: FormData): Promise<void> {
  const where = text(f, "where");
  const purpose = text(f, "purpose");
  await run("/finance?view=controls", async () =>
    createGatewayRule({
      client: await client(),
      body: {
        city_slug: where.startsWith("city:") ? where.slice(5) : null,
        operator_id: where.startsWith("op:") ? where.slice(3) : null,
        purpose: (PURPOSES as readonly string[]).includes(purpose)
          ? (purpose as (typeof PURPOSES)[number])
          : null,
        online_allowed: text(f, "online") === "allow",
        reason_code: (RULE_REASONS as readonly string[]).includes(text(f, "reason_code"))
          ? (text(f, "reason_code") as RuleReason)
          : null,
        reason: text(f) || null,
      },
    }),
  );
}

/** End a rule (reason required, audit-logged); the next most specific rule then applies. */
export async function endGatewayRuleAction(ruleId: string, f: FormData): Promise<void> {
  await run("/finance?view=controls", async () =>
    endGatewayRule({
      client: await client(),
      path: { rule_id: ruleId },
      body: { reason: text(f) },
    }),
  );
}

export async function setFeeAction(f: FormData): Promise<void> {
  const bps = Number(text(f, "fee_bps"));
  await run("/finance?view=fee", async () =>
    setPlatformFee({
      client: await client(),
      body: {
        enabled: f.get("enabled") === "on",
        fee_bps: Number.isInteger(bps) ? bps : -1,
        applies_to: f.getAll("applies_to").map(String) as ("booking_amount" | "rent" | "deposit")[],
      },
    }),
  );
}

export async function testSendAction(
  channel: "sms" | "whatsapp" | "email" | "push",
): Promise<void> {
  const { data, error } = await sendTestMessage({ client: await client(), body: { channel } });
  if (error) redirect(`/integrations?error=${problemCode(error)}`);
  redirect(`/integrations?sent=${channel}&to=${encodeURIComponent(data?.to ?? "")}`);
}

export async function setFlagAction(key: string, enabled: boolean, f: FormData): Promise<void> {
  await run("/flags", async () =>
    setFeatureFlag({ client: await client(), path: { key }, body: { enabled, reason: text(f) } }),
  );
}

/**
 * Find a person by exact mobile or email. A POST to the API; the page is then opened with the account ids only, so
 * the phone or email never appears in a URL, the browser history or an access log.
 */
export async function findPersonAction(f: FormData): Promise<void> {
  const person = parsePerson(text(f, "person"));
  if (!person) redirect("/users?error=validation_failed");
  const { data, error } = await findUser({ client: await client(), body: person });
  if (error) redirect(`/users?error=${problemCode(error)}`);
  const by = "email" in person ? "email" : "phone";
  if (!data?.length) redirect(`/users?none=1&by=${by}`);
  redirect(`/users?ids=${data.map((u) => u.id).join(",")}&by=${by}`);
}

export async function setUserActiveAction(
  userId: string,
  active: boolean,
  back: string,
  f: FormData,
): Promise<void> {
  await run(back, async () =>
    setUserActive({
      client: await client(),
      path: { user_id: userId },
      body: { active, reason: text(f) },
    }),
  );
}

export async function closeDataRequestAction(
  id: string,
  action: "erase" | "reject",
  f: FormData,
): Promise<void> {
  const outcome = text(f, "outcome");
  await run("/users?view=requests", async () =>
    closeDataRequest({
      client: await client(),
      path: { request_id: id },
      body: { action, outcome: outcome || null },
    }),
  );
}

/** Support records a request that came by email or letter, with how the requester was identified. */
export async function recordDataRequestAction(
  userId: string,
  back: string,
  f: FormData,
): Promise<void> {
  const kind = f.get("kind") === "erasure" ? "erasure" : "export";
  await run(back, async () =>
    recordDataRequest({
      client: await client(),
      body: {
        user_id: userId,
        kind,
        identity_check: text(f, "identity_check"),
        reason: text(f) || null,
      },
    }),
  );
  redirect("/users?view=requests");
}
