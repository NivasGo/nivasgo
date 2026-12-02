import * as Crypto from "expo-crypto";
import * as SecureStore from "expo-secure-store";

/**
 * This install's device id, sent as X-Device-Id when logging in so owners and wardens are told about
 * logins from new devices ("New device logged in"). A random value made once and kept in the secure store
 * (this device only, not backed up); the API stores only a keyed hash of it. Not tied to the account:
 * logging out keeps it, so the same phone stays a known device.
 */
const KEY = "nivasgo.device-id";
let cached: string | null = null;

export async function deviceId(): Promise<string> {
  if (cached) return cached;
  const stored = await SecureStore.getItemAsync(KEY).catch(() => null);
  if (stored && /^[A-Za-z0-9_-]{16,64}$/.test(stored)) return (cached = stored);
  const id = Crypto.randomUUID();
  await SecureStore.setItemAsync(KEY, id, {
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  }).catch(() => undefined); // not stored: the next login just counts as a new device
  return (cached = id);
}

export async function deviceHeader(): Promise<{ "x-device-id": string }> {
  return { "x-device-id": await deviceId() };
}
