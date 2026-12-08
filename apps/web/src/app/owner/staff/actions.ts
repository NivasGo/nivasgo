"use server";

import {
  addStaffMember,
  payStaffMember,
  problemCode,
  setSalaryPosting,
  updateStaffMember,
  type StaffIn,
} from "@nivasgo/api-client";
import { WEB_SESSION, currentUser, sessionClient } from "@nivasgo/web-session";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { rupeesToPaise } from "@/lib/book";

/**
 * Staff actions (docs/adr/0032 §2). The API checks staff.manage and the operator; pages show the outcome from
 * `?done=` or `?error=`. Salary and advances become Income & expenses entries (Salaries).
 */
async function client(next: string) {
  if (!(await currentUser(WEB_SESSION))) redirect(`/owner/login?next=${encodeURIComponent(next)}`);
  return sessionClient(WEB_SESSION);
}

const headers = (operatorId: string) => (operatorId ? { "x-operator-id": operatorId } : undefined);
const str = (f: FormData, name: string) => String(f.get(name) ?? "").trim();
type StaffJob = StaffIn["job"];
const JOBS = ["cook", "cleaner", "warden", "security", "other"] as const;
const job = (f: FormData): StaffJob => {
  const j = str(f, "job");
  return (JOBS as readonly string[]).includes(j) ? (j as StaffJob) : "other";
};
const METHODS = ["cash", "upi", "bank", "card"] as const;
type Method = (typeof METHODS)[number];
const method = (f: FormData): Method => {
  const m = str(f, "method");
  return (METHODS as readonly string[]).includes(m) ? (m as Method) : "cash";
};

/** A 10-digit Indian mobile typed in any common way → +91XXXXXXXXXX; "" → null; anything else → undefined. */
function phone(text: string): string | null | undefined {
  const d = text.replace(/[\s-]/g, "").replace(/^\+?91(?=\d{10}$)/, "");
  if (!d) return null;
  return /^[6-9]\d{9}$/.test(d) ? `+91${d}` : undefined;
}

/** The linked app login from the form's select: a user id, or null for "No login". */
const loginOf = (f: FormData): string | null => {
  const id = str(f, "user_id");
  return /^[0-9a-f-]{36}$/i.test(id) ? id : null;
};

function back(path: string, result: { error?: unknown }, done: string, extra = ""): never {
  revalidatePath("/owner/staff", "layout");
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

export async function addStaffAction(operatorId: string, f: FormData): Promise<void> {
  const path = "/owner/staff";
  const salary = rupeesToPaise(str(f, "salary"));
  const ph = phone(str(f, "phone"));
  if (salary === null || ph === undefined) invalid(path);
  const r = await addStaffMember({
    client: await client(path),
    headers: headers(operatorId),
    body: {
      property_id: str(f, "property_id"),
      name: str(f, "name"),
      job: job(f),
      salary_paise: salary,
      joined_on: str(f, "joined_on"),
      phone: ph,
      user_id: loginOf(f),
    },
  });
  if (r.error) back(path, r, "");
  revalidatePath("/owner/staff", "layout");
  redirect(`/owner/staff/${r.data?.id}?done=added`);
}

export async function updateStaffAction(operatorId: string, id: string, f: FormData) {
  const path = `/owner/staff/${id}`;
  const salary = rupeesToPaise(str(f, "salary"));
  const ph = phone(str(f, "phone"));
  if (salary === null || ph === undefined) invalid(path);
  const r = await updateStaffMember({
    client: await client(path),
    headers: headers(operatorId),
    path: { staff_member_id: id },
    body: {
      name: str(f, "name"),
      job: job(f),
      salary_paise: salary,
      phone: ph,
      active: str(f, "active") !== "false",
      ...(f.has("user_id") ? { user_id: loginOf(f) } : {}),
    },
  });
  back(path, r, "updated");
}

export async function payStaffAction(operatorId: string, id: string, f: FormData) {
  const path = `/owner/staff/${id}`;
  const kind = str(f, "kind") === "advance" ? "advance" : "salary";
  const amount = rupeesToPaise(str(f, "amount"));
  const recovered = kind === "salary" ? rupeesToPaise(str(f, "recovered") || "0") : 0;
  if (!amount || amount <= 0 || recovered === null) invalid(path);
  const r = await payStaffMember({
    client: await client(path),
    headers: headers(operatorId),
    path: { staff_member_id: id },
    body: {
      kind,
      amount_paise: amount,
      recovered_paise: recovered,
      method: method(f),
      entry_date: str(f, "entry_date") || null,
      note: str(f, "note") || null,
    },
  });
  back(path, r, "paid", `&ref=${encodeURIComponent(r.data?.ref ?? "")}`);
}

/**
 * Post salary as a bill each month (daily-ops follow-ups 2026-12-08): on, with the day of the month and how the
 * salary is usually paid, or off. The bill is never paid on its own (Bills to pay).
 */
export async function salaryPostingAction(
  operatorId: string,
  id: string,
  on: boolean,
  f: FormData,
) {
  const path = `/owner/staff/${id}`;
  const day = Number(str(f, "day") || "1");
  if (!Number.isInteger(day) || day < 1 || day > 31) invalid(path);
  const r = await setSalaryPosting({
    client: await client(path),
    headers: headers(operatorId),
    path: { staff_member_id: id },
    body: { on, day_of_month: day, method: method(f) },
  });
  back(path, r, on ? "posting_on" : "posting_off", "#posting");
}
