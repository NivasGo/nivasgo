/**
 * Encryption at rest for what the owner's offline queue keeps on the phone (docs/adr/0024, #15 review).
 * Pure logic, unit-tested in test/vault.test.ts; src/vault.ts supplies the phone's key store, random bytes
 * and storage.
 *
 * - AES-256-GCM. The key is 32 random bytes made once per install and kept in expo-secure-store (keychain /
 *   keystore, "this device only"), never in AsyncStorage or a backup. AsyncStorage holds only ciphertext.
 * - Each write uses a fresh 12-byte nonce. The storage name is the associated data, so a blob copied to
 *   another account's slot does not open.
 * - Anything that does not open (wrong key after a reinstall or restore, tampering) is treated as empty and
 *   removed: the queue can be lost, never read by someone else.
 * - The queue is cleared on any end of the session the app learns of: logout, a refresh the API refuses
 *   (session revoked or expired), or the account losing its owner/warden role (`sessionEnded`).
 */
import { gcm } from "@noble/ciphers/aes.js";
import type { QueueItem } from "@/queue-core";

export const KEY_BYTES = 32;
export const NONCE_BYTES = 12;
const VERSION = 1;

const utf8 = new TextEncoder();
const fromUtf8 = new TextDecoder("utf-8", { fatal: true });

export function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(s);
}

export function fromBase64(text: string): Uint8Array {
  const s = atob(text);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

export function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function fromHex(hex: string): Uint8Array {
  if (!/^(?:[0-9a-f]{2})+$/.test(hex)) throw new Error("bad key");
  return Uint8Array.from(hex.match(/../g) ?? [], (h) => parseInt(h, 16));
}

/** version byte + nonce + ciphertext (with the GCM tag). */
export function seal(
  plain: Uint8Array,
  key: Uint8Array,
  nonce: Uint8Array,
  aad: string,
): Uint8Array {
  if (key.length !== KEY_BYTES || nonce.length !== NONCE_BYTES) throw new Error("bad key or nonce");
  const body = gcm(key, nonce, utf8.encode(aad)).encrypt(plain);
  const out = new Uint8Array(1 + NONCE_BYTES + body.length);
  out[0] = VERSION;
  out.set(nonce, 1);
  out.set(body, 1 + NONCE_BYTES);
  return out;
}

/** Throws when the blob was not sealed with this key and this associated data (or was changed). */
export function open(sealed: Uint8Array, key: Uint8Array, aad: string): Uint8Array {
  if (sealed.length < 1 + NONCE_BYTES + 16 || sealed[0] !== VERSION) throw new Error("not sealed");
  const nonce = sealed.subarray(1, 1 + NONCE_BYTES);
  return gcm(key, nonce, utf8.encode(aad)).decrypt(sealed.subarray(1 + NONCE_BYTES));
}

export const sealText = (text: string, key: Uint8Array, nonce: Uint8Array, aad: string) =>
  toBase64(seal(utf8.encode(text), key, nonce, aad));

export const openText = (text: string, key: Uint8Array, aad: string) =>
  fromUtf8.decode(open(fromBase64(text), key, aad));

/** Where things live on the phone; the real ones are AsyncStorage, expo-secure-store and expo-crypto. */
export type KeyValue = {
  get: (name: string) => Promise<string | null>;
  set: (name: string, value: string) => Promise<void>;
  remove: (name: string) => Promise<void>;
};
export type Platform = {
  storage: KeyValue;
  secrets: KeyValue;
  random: (n: number) => Uint8Array;
  /** The account's encrypted queued photos (a folder per account). */
  photos: { removeFor: (userId: string) => void };
};

export const KEY_NAME = "nivasgo.queue-key";
export const queueName = (userId: string) => `nivasgo.queue.${userId}`;

/** The install's key: made on first use, then always the same one from the secure store. */
export async function installKey(p: Platform): Promise<Uint8Array> {
  const stored = await p.secrets.get(KEY_NAME);
  if (stored) {
    try {
      const key = fromHex(stored);
      if (key.length === KEY_BYTES) return key;
    } catch {
      /* unreadable: make a new one (old ciphertext then reads as empty) */
    }
  }
  const key = p.random(KEY_BYTES);
  await p.secrets.set(KEY_NAME, toHex(key));
  return key;
}

/** The account's queue, encrypted in storage. */
export function queueStore(p: Platform) {
  return {
    async load(userId: string): Promise<QueueItem[]> {
      const name = queueName(userId);
      const raw = await p.storage.get(name);
      if (!raw) return [];
      try {
        const items = JSON.parse(openText(raw, await installKey(p), name)) as unknown;
        if (Array.isArray(items)) return items as QueueItem[];
      } catch {
        /* falls through: unreadable */
      }
      // Not ours to read (other key, plaintext from an old build, changed): the queue and the photos it
      // pointed to go together, since nothing could ever send those photos.
      await p.storage.remove(name);
      p.photos.removeFor(userId);
      return [];
    },
    async save(userId: string, items: QueueItem[]): Promise<void> {
      const name = queueName(userId);
      if (!items.length) return p.storage.remove(name);
      const key = await installKey(p);
      await p.storage.set(name, sealText(JSON.stringify(items), key, p.random(NONCE_BYTES), name));
    },
    async clear(userId: string): Promise<void> {
      await p.storage.remove(queueName(userId));
      p.photos.removeFor(userId);
    },
  };
}

export type SessionEnd = "logout" | "revoked" | "role_removed";

const QUEUE_ROLES = ["owner", "warden"];

/** Whether this account can still have queued owner actions (an owner or warden grant). */
export function canQueue(me: { grants: { role: string }[] } | null): boolean {
  return !!me?.grants.some((g) => QUEUE_ROLES.includes(g.role));
}

/**
 * What a change of the signed-in account means for the queue: `null` while nothing ended; otherwise the
 * reason it must be cleared. `refresh` is the API's answer to the last token refresh: "ok", "offline" (no
 * network: not an end), or "refused" (revoked, expired, reused: the session is over).
 */
export function sessionEnded(
  before: { grants: { role: string }[] } | null,
  after: { grants: { role: string }[] } | null,
  refresh: "ok" | "offline" | "refused",
): SessionEnd | null {
  if (refresh === "refused") return "revoked";
  if (refresh === "offline") return null;
  if (canQueue(before) && after && !canQueue(after)) return "role_removed";
  return null;
}

/** Classifies a refresh answer by its problem code: only a network problem keeps the session. */
export function refreshAnswer(ok: boolean, code: string | null): "ok" | "offline" | "refused" {
  if (ok) return "ok";
  return code === "network_error" ? "offline" : "refused";
}

/** Session-end hooks, run in order, best effort: ending a session must always complete. */
export function sessionEnds() {
  const hooks = new Set<(why: SessionEnd) => Promise<void>>();
  return {
    on(hook: (why: SessionEnd) => Promise<void>) {
      hooks.add(hook);
      return () => {
        hooks.delete(hook);
      };
    },
    async end(why: SessionEnd) {
      for (const hook of [...hooks]) await hook(why).catch(() => undefined);
    },
  };
}

/**
 * Ends the session on the phone: in-memory listeners first (they reset screens), then the account's
 * encrypted queue and every kept photo are removed. Used for logout, a refused refresh and a removed role.
 */
export async function endSession(
  store: { clear: (userId: string) => Promise<void> },
  hooks: { end: (why: SessionEnd) => Promise<void> },
  why: SessionEnd,
  userId: string | null,
  removePhotos: () => void,
): Promise<void> {
  await hooks.end(why);
  if (userId) await store.clear(userId).catch(() => undefined);
  try {
    removePhotos();
  } catch {
    /* nothing to remove */
  }
}
