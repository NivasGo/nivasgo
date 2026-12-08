"use server";

import {
  addBookCategory,
  addBookEntry,
  addBookOpening,
  addBookRecurring,
  addCashCount,
  approveExpenseClaim,
  payBookBill,
  problemCode,
  rejectExpenseClaim,
  reverseBookEntry,
  skipBookBill,
  updateBookCategory,
  updateBookRecurring,
} from "@nivasgo/api-client";
import { WEB_SESSION, currentUser, sessionClient } from "@nivasgo/web-session";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { rupeesToPaise } from "@/lib/book";

/**
 * Income & expenses actions (docs/adr/0032). The API checks the permission (book.write / book.reverse /
 * book.manage) and the operator; pages show the outcome from `?done=` or `?error=`.
 */
async function client(next: string) {
  if (!(await currentUser(WEB_SESSION))) redirect(`/owner/login?next=${encodeURIComponent(next)}`);
  return sessionClient(WEB_SESSION);
}

const headers = (operatorId: string) => (operatorId ? { "x-operator-id": operatorId } : undefined);
const str = (f: FormData, name: string) => String(f.get(name) ?? "").trim();
const opt = (f: FormData, name: string) => str(f, name) || null;
const METHODS = ["cash", "upi", "bank", "card"] as const;
type Method = (typeof METHODS)[number];
const method = (f: FormData): Method => {
  const m = str(f, "method");
  return (METHODS as readonly string[]).includes(m) ? (m as Method) : "cash";
};

function back(path: string, result: { error?: unknown }, done: string, extra = ""): never {
  revalidatePath("/owner/book", "layout");
  const sep = path.includes("?") ? "&" : "?";
  redirect(
    result.error
      ? `${path}${sep}error=${problemCode(result.error)}`
      : `${path}${sep}done=${done}${extra}`,
  );
}

function invalid(path: string): never {
  const sep = path.includes("?") ? "&" : "?";
  redirect(`${path}${sep}error=validation_failed`);
}

/**
 * Add income or an expense. A cash expense that would take cash in hand below ₹0 comes back as `cashWouldBe`
 * (paise, negative) so the form can ask "was this paid from the bank?"; "Save anyway" posts confirm_negative_cash.
 */
export async function addEntryAction(
  operatorId: string,
  f: FormData,
): Promise<{ cashWouldBe: number } | void> {
  const direction = str(f, "direction") === "in" ? "in" : "out";
  const path = `/owner/book/add?direction=${direction}`;
  const amount = rupeesToPaise(str(f, "amount"));
  if (!amount || amount <= 0) invalid(path);
  const r = await addBookEntry({
    client: await client(path),
    headers: headers(operatorId),
    body: {
      property_id: str(f, "property_id"),
      direction,
      amount_paise: amount,
      method: method(f),
      category_id: str(f, "category_id"),
      entry_date: opt(f, "entry_date"),
      vendor: opt(f, "vendor"),
      note: opt(f, "note"),
      receipt_upload_id: opt(f, "receipt_upload_id"),
      confirm_negative_cash: str(f, "confirm_negative_cash") === "1",
    },
  });
  const counts = (r.error as { counts?: Record<string, number> } | undefined)?.counts;
  if (
    r.error &&
    problemCode(r.error) === "book_cash_negative" &&
    counts?.cash_would_be_paise != null
  ) {
    return { cashWouldBe: counts.cash_would_be_paise };
  }
  if (r.error) back(path, r, "");
  revalidatePath("/owner/book", "layout");
  redirect(`/owner/book?done=saved&ref=${encodeURIComponent(r.data?.ref ?? "")}`);
}

export async function reverseAction(operatorId: string, entryId: string, f: FormData) {
  const path = `/owner/book/entries/${entryId}`;
  const r = await reverseBookEntry({
    client: await client(path),
    headers: headers(operatorId),
    path: { book_entry_id: entryId },
    body: { reason: str(f, "reason") },
  });
  back(path, r, "reversed");
}

export async function cashCountAction(operatorId: string, f: FormData): Promise<void> {
  const path = "/owner/book/cash";
  const counted = rupeesToPaise(str(f, "counted"));
  if (counted === null) invalid(path);
  const r = await addCashCount({
    client: await client(path),
    headers: headers(operatorId),
    body: { property_id: str(f, "property_id"), counted_paise: counted, note: opt(f, "note") },
  });
  back(path, r, "counted");
}

export async function openingAction(operatorId: string, f: FormData): Promise<void> {
  const path = "/owner/book/cash";
  const amount = rupeesToPaise(str(f, "amount"), true);
  if (amount === null) invalid(path);
  const r = await addBookOpening({
    client: await client(path),
    headers: headers(operatorId),
    body: {
      property_id: str(f, "property_id"),
      account: str(f, "account") === "bank" ? "bank" : "cash",
      amount_paise: amount,
      as_of: str(f, "as_of"),
    },
  });
  back(path, r, "opening");
}

export async function addCategoryAction(operatorId: string, f: FormData): Promise<void> {
  const path = "/owner/book/categories";
  const r = await addBookCategory({
    client: await client(path),
    headers: headers(operatorId),
    body: { direction: str(f, "direction") === "in" ? "in" : "out", name: str(f, "name") },
  });
  back(path, r, "category");
}

export async function toggleCategoryAction(operatorId: string, id: string, hidden: boolean) {
  const path = "/owner/book/categories";
  const r = await updateBookCategory({
    client: await client(path),
    headers: headers(operatorId),
    path: { category_id: id },
    body: { hidden },
  });
  back(path, r, hidden ? "hidden" : "shown");
}

export async function addRecurringAction(operatorId: string, f: FormData): Promise<void> {
  const path = "/owner/book/bills";
  const amount = rupeesToPaise(str(f, "amount"));
  if (!amount) invalid(path);
  const weekly = str(f, "frequency") === "weekly";
  const r = await addBookRecurring({
    client: await client(path),
    headers: headers(operatorId),
    body: {
      property_id: str(f, "property_id"),
      category_id: str(f, "category_id"),
      amount_paise: amount,
      method: method(f),
      vendor: opt(f, "vendor"),
      frequency: weekly ? "weekly" : "monthly",
      day_of_month: weekly ? null : Number(str(f, "day_of_month") || "1"),
      weekday: weekly ? Number(str(f, "weekday") || "1") : null,
      starts_on: opt(f, "starts_on"),
    },
  });
  back(path, r, "recurring");
}

export async function toggleRecurringAction(
  operatorId: string,
  item: {
    id: string;
    amount_paise: number;
    method: Method;
    vendor: string | null;
    note: string | null;
  },
  active: boolean,
) {
  const path = "/owner/book/bills";
  const r = await updateBookRecurring({
    client: await client(path),
    headers: headers(operatorId),
    path: { recurring_id: item.id },
    body: {
      amount_paise: item.amount_paise,
      method: item.method,
      vendor: item.vendor,
      note: item.note,
      active,
    },
  });
  back(path, r, active ? "resumed" : "paused");
}

export async function payBillAction(operatorId: string, billId: string) {
  const path = "/owner/book/bills";
  const r = await payBookBill({
    client: await client(path),
    headers: headers(operatorId),
    path: { bill_id: billId },
    body: {},
  });
  back(path, r, "paid", r.data ? `&ref=${encodeURIComponent(r.data.ref)}` : "");
}

export async function skipBillAction(operatorId: string, billId: string, f: FormData) {
  const path = "/owner/book/bills";
  const r = await skipBookBill({
    client: await client(path),
    headers: headers(operatorId),
    path: { bill_id: billId },
    body: { reason: str(f, "reason") },
  });
  back(path, r, "skipped");
}

/** Back to the claims list as it was shown (one property or all of them, and the status filter). */
function claimsPath(f: FormData): string {
  const q = new URLSearchParams();
  if (str(f, "all") === "1") q.set("all", "1");
  const status = str(f, "status");
  if (["submitted", "approved", "rejected", "all"].includes(status)) q.set("status", status);
  const qs = q.toString();
  return qs ? `/owner/book/claims?${qs}` : "/owner/book/claims";
}

export async function approveClaimAction(operatorId: string, claimId: string, f: FormData) {
  const path = claimsPath(f);
  const r = await approveExpenseClaim({
    client: await client(path),
    headers: headers(operatorId),
    path: { claim_id: claimId },
    body: { method: method(f) },
  });
  back(path, r, "approved", `&ref=${encodeURIComponent(r.data?.entry_ref ?? "")}`);
}

export async function rejectClaimAction(operatorId: string, claimId: string, f: FormData) {
  const path = claimsPath(f);
  const r = await rejectExpenseClaim({
    client: await client(path),
    headers: headers(operatorId),
    path: { claim_id: claimId },
    body: { reason: str(f, "reason") },
  });
  back(path, r, "rejected");
}
