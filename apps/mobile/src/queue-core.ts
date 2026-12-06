/**
 * The owner's offline queue (docs/adr/0024), pure logic: what is queued, in which order it is sent, and
 * what happens to each answer. src/offline.tsx stores it and sends it. Unit-tested in test/queue.test.ts.
 *
 * - Only these owner actions are queued, and only when the phone is offline (or the API can't be reached).
 *   Each carries an Idempotency-Key (its `key`), so a replay that reaches the API twice is done once.
 * - Items go out one at a time, oldest first. A network problem stops the round (order is kept) and the
 *   item waits; the API refusing it (a 4xx: the bed was taken, the stay closed...) marks it failed with the
 *   reason, for the owner to read and dismiss. It is never silently dropped.
 * - The API keeps idempotency keys for 7 days, so an item older than 6 days is not sent: it is marked
 *   failed ("queue_too_old") for the owner to check and redo.
 * - No names in labels: "Cash ₹4,500 · Room 101 B", never the resident's name.
 */

export type PoliceStatus = "not_started" | "submitted" | "verified" | "rejected";

export type QueuedOp =
  | {
      kind: "record_payment";
      stayId: string;
      amountPaise: number;
      method: "cash" | "upi" | "bank" | "card";
      ref: string | null;
    }
  | { kind: "police_verification"; stayId: string; status: PoliceStatus }
  | { kind: "notice"; stayId: string; date: string }
  | { kind: "confirm_vacancy"; propertyId: string }
  | { kind: "mark_booking_paid"; bookingId: string; reference: string }
  | {
      kind: "cctv_check";
      propertyId: string;
      total: number;
      working: number;
      photoUri: string;
      contentType: string;
      size: number;
    }
  | {
      // Income & expenses (docs/adr/0032): an expense or income, with an optional receipt photo.
      kind: "add_book_entry";
      propertyId: string;
      direction: "in" | "out";
      amountPaise: number;
      method: "cash" | "upi" | "bank" | "card";
      categoryId: string;
      entryDate: string;
      vendor: string | null;
      note: string | null;
      photo: { uri: string; contentType: string; size: number } | null;
      /** "Save anyway" after the API said cash in hand would go below ₹0 (book_cash_negative). */
      confirmNegativeCash?: boolean;
    }
  | {
      // Expense claims (docs/adr/0032 §2): staff or a warden sends what they paid, for the owner to approve.
      kind: "submit_expense_claim";
      propertyId: string;
      amountPaise: number;
      categoryId: string;
      spentOn: string;
      vendor: string | null;
      note: string | null;
      photo: { uri: string; contentType: string; size: number } | null;
    };

export type QueueItem = {
  key: string; // the Idempotency-Key (a UUID)
  op: QueuedOp;
  label: string;
  queuedAt: string; // ISO time on the phone
  state: "waiting" | "failed";
  code?: string; // why it failed (an API error code)
  attempts: number;
};

export type Outcome =
  { ok: true } | { ok: false; code: string; retry: boolean; counts?: Record<string, number> };

export const MAX_AGE_MS = 6 * 24 * 3600 * 1000;

/** Can this failure be tried again later (no network, server trouble, rate limit), or is it final? */
export function classify(status: number | undefined, code: string): Outcome {
  const retry =
    code === "network_error" ||
    code === "rate_limited" ||
    status === undefined ||
    status === 0 ||
    status === 408 ||
    status === 429 ||
    status >= 500;
  return { ok: false, code, retry };
}

export function enqueue(
  items: QueueItem[],
  item: Omit<QueueItem, "state" | "attempts">,
): QueueItem[] {
  if (items.some((x) => x.key === item.key)) return items;
  return [...items, { ...item, state: "waiting", attempts: 0 }];
}

/** Apply one answer: sent → removed; final failure → kept as failed with its reason; retry → waits. */
export function settle(items: QueueItem[], key: string, outcome: Outcome): QueueItem[] {
  if (outcome.ok) return items.filter((x) => x.key !== key);
  return items.map((x) =>
    x.key !== key
      ? x
      : outcome.retry
        ? { ...x, attempts: x.attempts + 1 }
        : { ...x, state: "failed", code: outcome.code, attempts: x.attempts + 1 },
  );
}

/** Items too old to replay safely become failed ("queue_too_old"). */
export function expireOld(items: QueueItem[], now: Date): QueueItem[] {
  return items.map((x) =>
    x.state === "waiting" && now.getTime() - new Date(x.queuedAt).getTime() > MAX_AGE_MS
      ? { ...x, state: "failed", code: "queue_too_old" }
      : x,
  );
}

/** The waiting items, oldest first: the order they are sent in. */
export function waiting(items: QueueItem[]): QueueItem[] {
  return items
    .filter((x) => x.state === "waiting")
    .sort((a, b) => a.queuedAt.localeCompare(b.queuedAt));
}

export function dismiss(items: QueueItem[], key: string): QueueItem[] {
  return items.filter((x) => !(x.key === key && x.state === "failed"));
}

/**
 * One sending round: oldest first, stopping at the first item that must wait (keeps the order).
 * `send` performs the API call for an item and reports the outcome.
 */
export async function flush(
  items: QueueItem[],
  send: (item: QueueItem) => Promise<Outcome>,
  now: Date,
): Promise<QueueItem[]> {
  let current = expireOld(items, now);
  for (const item of waiting(current)) {
    const outcome = await send(item);
    current = settle(current, item.key, outcome);
    if (!outcome.ok && outcome.retry) break;
  }
  return current;
}
