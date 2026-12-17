import {
  API_URL,
  SEED_OWNER_PHONE,
  clearRateLimits,
  existingAccounts,
  randomPhone,
} from "../stack";
import { demoPassword, emailFor, verifyEmail } from "./helpers";

// Pay by UPI, the tenant's side (UPI PR 4): the owner's answers and the setup go through the API, so the specs and
// the screenshot walk look only at what the tenant sees. Seed (apps/api/scripts/seed.py): Sri Sai Hostels (owner
// Ramesh K.) has the active, fictional UPI ID ramesh.demo@nivasgo and booking amounts by UPI allowed.

/** Clears rate limits before a login; the screenshot walk points it at the local stack's database instead. */
let resetRateLimits: () => void = clearRateLimits;
export function useRateLimitReset(fn: () => void): void {
  resetRateLimits = fn;
}

export const PG = "Sri Sai Ladies Hostel";
export const UPI_ID = "ramesh.demo@nivasgo";
export const UPI_NAME = "Ramesh Kumar";

export async function api<T>(
  method: string,
  path: string,
  token?: string,
  body?: unknown,
): Promise<T> {
  const r = await fetch(`${API_URL}${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!r.ok)
    throw new Error(`${method} ${path}: HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
  return (await r.json()) as T;
}

/**
 * Logs in through the API with email + password and returns the access token (docs/adr/0036). With `name`, a new
 * number signs up by email first and opens its verify link (so it may request to book).
 */
export async function apiLogin(phone: string, name?: string): Promise<string> {
  resetRateLimits();
  const email = emailFor(phone);
  if (name) {
    const since = new Date();
    const r = await api<{ auth: { access_token: string } | null }>(
      "POST",
      "/v1/auth/signup",
      undefined,
      {
        name,
        email,
        phone,
        password: demoPassword(),
        accept_terms: true,
        language: "en",
        client: "web",
      },
    );
    if (!r.auth)
      throw new Error(`Sign-up did not sign in (does ${email} have an account already?)`);
    existingAccounts.add(phone); // the browser logs this one in; it never signs up again
    await verifyEmail(email, since);
    return r.auth.access_token;
  }
  const r = await api<{ access_token: string }>("POST", "/v1/auth/password/login", undefined, {
    email,
    password: demoPassword(),
    client: "web",
  });
  return r.access_token;
}

type MapRoom = {
  sharing: number;
  ac: boolean;
  attached_bath: boolean;
  monthly_rent_paise: number;
  beds: { status: string }[];
};

export type UpiPayment = {
  id: string;
  ref: string;
  status: string;
  late: boolean;
  amount_paise: number;
};

export type Setup = {
  phone: string;
  name: string;
  tenant: string;
  owner: string;
  bookingId: string;
  bookingRef: string;
  property: string;
};

/** A new tenant with a request to book at Sri Sai Ladies Hostel that the owner accepted (the bed is held). */
export async function acceptedBooking(first: string, moveInDays = 6): Promise<Setup> {
  const owner = await apiLogin(SEED_OWNER_PHONE);
  const props = await api<{ id: string; name: string }[]>("GET", "/v1/properties", owner);
  // Sri Sai first; when other specs on this stack hold its beds, another property of the same owner (the UPI ID is
  // the operator's).
  props.sort((a, b) => Number(b.name === PG) - Number(a.name === PG));
  let pid = "";
  let property = PG;
  let room: MapRoom | undefined;
  for (const p of props) {
    const map = await api<{ rooms: MapRoom[] }>("GET", `/v1/properties/${p.id}/bed-map`, owner);
    room = map.rooms.find((r) => r.beds.some((b) => b.status === "available"));
    if (room) {
      pid = p.id;
      property = p.name;
      break;
    }
  }
  if (!room) throw new Error("no available bed at the seed owner's properties");
  const phone = randomPhone();
  const name = `${first}${Date.now() % 100000} E2E`;
  const tenant = await apiLogin(phone, name);
  const moveIn = new Date(Date.now() + moveInDays * 86400_000).toISOString().slice(0, 10);
  const b = await api<{ id: string; ref: string }>("POST", "/v1/bookings", tenant, {
    property_id: pid,
    sharing: room.sharing,
    ac: room.ac,
    attached_bath: room.attached_bath,
    rent_paise: room.monthly_rent_paise,
    move_in_date: moveIn,
    stay_months: 6,
    occupation: "IT employee",
    share_consent: true,
  });
  await api("POST", `/v1/owner/bookings/${b.id}/accept`, owner, {});
  return { phone, name, tenant, owner, bookingId: b.id, bookingRef: b.ref, property };
}

/** The tenant's newest Pay by UPI order (what the tenant's own list says). */
export async function newestOrder(s: Setup): Promise<UpiPayment> {
  const r = await api<{ items: UpiPayment[] }>("GET", "/v1/me/upi-payments", s.tenant);
  return r.items[0]!;
}

export const ownerReceived = (s: Setup, id: string) =>
  api("POST", "/v1/upi-payments/received", s.owner, { payment_id: id });
export const ownerNotReceived = (s: Setup, id: string, reason: string) =>
  api("POST", "/v1/upi-payments/not-received", s.owner, { payment_id: id, reason });
/** Not received with one of the owner's ready reasons (stored as a code; each reader sees it in their language). */
export const ownerNotReceivedReady = (s: Setup, id: string, reason_code: string) =>
  api("POST", "/v1/upi-payments/not-received", s.owner, { payment_id: id, reason_code });
export const ownerRefund = (s: Setup, id: string, reason: string) =>
  api("POST", "/v1/upi-payments/record-refund", s.owner, { payment_id: id, reason });
export const tenantCancels = (s: Setup, reason: string) =>
  api("POST", `/v1/bookings/${s.bookingId}/cancel`, s.tenant, { reason });

/** NivasGo support's answer to a reported payment (the admin console needs TOTP, so the specs write it directly). */
export function resolveReportSql(paymentRef: string, answer: string): string {
  if (!/^PY-[2-9A-HJ-NP-Z]{6}$/.test(paymentRef)) throw new Error("not a payment reference");
  return `UPDATE disputes SET status = 'resolved', resolution = '${answer.replace(/'/g, "''")}',
            resolved_by = (SELECT id FROM users WHERE phone = '+919000019994'), resolved_at = now()
          WHERE payment_order_id = (SELECT id FROM payment_orders WHERE ref = '${paymentRef}')`;
}
