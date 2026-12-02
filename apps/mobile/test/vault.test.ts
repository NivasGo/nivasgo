import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { QueueItem } from "../src/queue-core";
import {
  endSession,
  installKey,
  KEY_NAME,
  open,
  openText,
  queueName,
  queueStore,
  refreshAnswer,
  seal,
  sealText,
  sessionEnded,
  sessionEnds,
  type KeyValue,
  type Platform,
  type SessionEnd,
} from "../src/vault-core";

function memory(): KeyValue & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    get: async (n) => data.get(n) ?? null,
    set: async (n, v) => void data.set(n, v),
    remove: async (n) => void data.delete(n),
  };
}

function phone(): Platform & {
  storage: ReturnType<typeof memory>;
  secrets: ReturnType<typeof memory>;
  removedPhotos: string[];
} {
  const removedPhotos: string[] = [];
  return {
    storage: memory(),
    secrets: memory(),
    random: (n) => new Uint8Array(randomBytes(n)),
    photos: { removeFor: (userId) => void removedPhotos.push(userId) },
    removedPhotos,
  };
}

const payment: QueueItem = {
  key: "7d0c6a56-2f4e-4a57-9d55-0f5f0f2d8c11",
  op: {
    kind: "record_payment",
    stayId: "s1",
    amountPaise: 450000,
    method: "cash",
    ref: "UPI-98765",
  },
  label: "Cash ₹4,500 · Room 101 B",
  queuedAt: "2026-12-02T10:00:00.000Z",
  state: "waiting",
  attempts: 0,
};

const owner = { id: "u1", grants: [{ role: "owner" }] };
const tenant = { id: "u1", grants: [{ role: "tenant" }] };

describe("encryption (AES-256-GCM)", () => {
  const key = new Uint8Array(randomBytes(32));
  const nonce = () => new Uint8Array(randomBytes(12));

  it("round-trips text and bytes", () => {
    const text = "Cash ₹4,500 · గది 101";
    expect(openText(sealText(text, key, nonce(), "a"), key, "a")).toBe(text);
    const bytes = new Uint8Array(randomBytes(5000));
    expect(open(seal(bytes, key, nonce(), "photo"), key, "photo")).toEqual(bytes);
  });

  it("uses a fresh nonce, so the same text never looks the same", () => {
    expect(sealText("same", key, nonce(), "a")).not.toBe(sealText("same", key, nonce(), "a"));
  });

  it("refuses the wrong key, other associated data and any change", () => {
    const sealed = seal(new TextEncoder().encode("hello"), key, nonce(), "nivasgo.queue.u1");
    expect(() => open(sealed, new Uint8Array(randomBytes(32)), "nivasgo.queue.u1")).toThrow();
    expect(() => open(sealed, key, "nivasgo.queue.u2")).toThrow(); // moved to another account's slot
    const changed = sealed.slice();
    changed[changed.length - 1] = (changed[changed.length - 1] ?? 0) ^ 1;
    expect(() => open(changed, key, "nivasgo.queue.u1")).toThrow();
    expect(() => open(new Uint8Array(10), key, "nivasgo.queue.u1")).toThrow();
  });
});

describe("encrypted queue storage", () => {
  it("keeps only ciphertext in storage and the key in the secure store", async () => {
    const p = phone();
    const store = queueStore(p);
    await store.save("u1", [payment]);
    const raw = p.storage.data.get(queueName("u1")) ?? "";
    expect(raw).not.toContain("record_payment");
    expect(raw).not.toContain("Room 101");
    expect(raw).not.toContain("450000");
    expect([...p.storage.data.keys()]).toEqual([queueName("u1")]); // no key in AsyncStorage
    expect(p.secrets.data.get(KEY_NAME)).toMatch(/^[0-9a-f]{64}$/);
    expect(await store.load("u1")).toEqual([payment]);
  });

  it("makes the install key once and reuses it", async () => {
    const p = phone();
    const a = await installKey(p);
    expect(await installKey(p)).toEqual(a);
  });

  it("treats what it cannot open as empty and removes it (reinstall, restore, old plaintext)", async () => {
    const p = phone();
    const store = queueStore(p);
    await store.save("u1", [payment]);
    p.secrets.data.clear(); // a new install: a different key
    expect(await store.load("u1")).toEqual([]);
    expect(p.storage.data.has(queueName("u1"))).toBe(false);
    expect(p.removedPhotos).toEqual(["u1"]); // its encrypted photos go with it
    p.storage.data.set(queueName("u2"), JSON.stringify([payment])); // plaintext from an older build
    expect(await store.load("u2")).toEqual([]);
    expect(p.storage.data.has(queueName("u2"))).toBe(false);
  });

  it("a readable queue keeps its photos; an empty slot removes none", async () => {
    const p = phone();
    const store = queueStore(p);
    await store.save("u1", [payment]);
    await store.load("u1");
    await store.load("u2");
    expect(p.removedPhotos).toEqual([]);
  });

  it("an empty queue leaves nothing behind", async () => {
    const p = phone();
    const store = queueStore(p);
    await store.save("u1", [payment]);
    await store.save("u1", []);
    expect(p.storage.data.size).toBe(0);
  });
});

describe("clearing the queue when the session ends", () => {
  it("a refused refresh (revoked session) clears the queue and its photos", async () => {
    const p = phone();
    const store = queueStore(p);
    await store.save("u1", [payment]);
    const hooks = sessionEnds();
    const heard: SessionEnd[] = [];
    hooks.on(async (why) => void heard.push(why));
    let photosRemoved = false;

    const answer = refreshAnswer(false, "session_revoked");
    expect(answer).toBe("refused");
    const why = sessionEnded(owner, null, answer);
    expect(why).toBe("revoked");
    await endSession(store, hooks, why!, "u1", () => (photosRemoved = true));

    expect(heard).toEqual(["revoked"]);
    expect(photosRemoved).toBe(true);
    expect(p.storage.data.size).toBe(0);
    expect(await store.load("u1")).toEqual([]);
  });

  it("no network is not an end; any other refusal is", () => {
    expect(refreshAnswer(false, "network_error")).toBe("offline");
    expect(sessionEnded(owner, null, "offline")).toBeNull();
    for (const code of ["token_expired", "unauthenticated", "refresh_reused", "internal_error"]) {
      expect(refreshAnswer(false, code)).toBe("refused");
    }
    expect(refreshAnswer(true, null)).toBe("ok");
  });

  it("losing the owner or warden role ends the queue; other updates do not", () => {
    expect(sessionEnded(owner, tenant, "ok")).toBe("role_removed");
    expect(sessionEnded(owner, { grants: [{ role: "staff" }] }, "ok")).toBe("role_removed");
    expect(sessionEnded(owner, owner, "ok")).toBeNull();
    expect(sessionEnded(owner, { grants: [{ role: "warden" }] }, "ok")).toBeNull();
    expect(sessionEnded(null, owner, "ok")).toBeNull(); // signing in
    expect(sessionEnded(tenant, tenant, "ok")).toBeNull();
  });

  it("logout clears it, and a failing listener never stops the clearing", async () => {
    const p = phone();
    const store = queueStore(p);
    await store.save("u1", [payment]);
    const hooks = sessionEnds();
    hooks.on(async () => {
      throw new Error("screen gone");
    });
    await endSession(store, hooks, "logout", "u1", () => undefined);
    expect(p.storage.data.size).toBe(0);
  });
});
