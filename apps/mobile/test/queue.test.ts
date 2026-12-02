import { describe, expect, it } from "vitest";
import { classify, dismiss, enqueue, flush, type Outcome, type QueueItem } from "../src/queue-core";

const now = new Date("2026-12-02T10:00:00Z");
const at = (minutesAgo: number) => new Date(now.getTime() - minutesAgo * 60_000).toISOString();

function item(key: string, minutesAgo: number): Omit<QueueItem, "state" | "attempts"> {
  return {
    key,
    op: { kind: "confirm_vacancy", propertyId: "p" },
    label: "Confirm beds",
    queuedAt: at(minutesAgo),
  };
}

describe("offline queue", () => {
  it("sends oldest first and removes what was sent", async () => {
    let q: QueueItem[] = [];
    q = enqueue(q, item("b", 1));
    q = enqueue(q, item("a", 5));
    q = enqueue(q, item("a", 5)); // the same key is queued once
    const sent: string[] = [];
    q = await flush(q, async (x) => (sent.push(x.key), { ok: true }), now);
    expect(sent).toEqual(["a", "b"]);
    expect(q).toEqual([]);
  });

  it("stops at a network problem and keeps the order", async () => {
    let q = enqueue(enqueue(enqueue([], item("a", 3)), item("b", 2)), item("c", 1));
    const sent: string[] = [];
    q = await flush(
      q,
      async (x): Promise<Outcome> =>
        x.key === "b" ? classify(undefined, "network_error") : (sent.push(x.key), { ok: true }),
      now,
    );
    expect(sent).toEqual(["a"]); // c waits behind b
    expect(q.map((x) => [x.key, x.state, x.attempts])).toEqual([
      ["b", "waiting", 1],
      ["c", "waiting", 0],
    ]);
  });

  it("keeps a refused action as failed, with the reason, until dismissed", async () => {
    let q = enqueue(enqueue([], item("a", 2)), item("b", 1));
    q = await flush(
      q,
      async (x): Promise<Outcome> => (x.key === "a" ? classify(409, "stay_closed") : { ok: true }),
      now,
    );
    expect(q).toHaveLength(1);
    expect(q[0]).toMatchObject({ key: "a", state: "failed", code: "stay_closed" });
    // A failed item is not sent again.
    const again = await flush(q, async () => ({ ok: true }), now);
    expect(again).toEqual(q);
    expect(dismiss(q, "a")).toEqual([]);
  });

  it("never replays an item older than the server keeps its key", async () => {
    let q = enqueue([], item("old", 7 * 24 * 60));
    let called = false;
    q = await flush(q, async () => ((called = true), { ok: true }), now);
    expect(called).toBe(false);
    expect(q[0]).toMatchObject({ state: "failed", code: "queue_too_old" });
  });

  it("classifies answers", () => {
    expect(classify(503, "internal_error")).toMatchObject({ retry: true });
    expect(classify(429, "rate_limited")).toMatchObject({ retry: true });
    expect(classify(422, "validation_failed")).toMatchObject({ retry: false });
    expect(classify(404, "stay_not_found")).toMatchObject({ retry: false });
  });
});
