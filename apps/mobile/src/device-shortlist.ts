import * as SecureStore from "expo-secure-store";

/**
 * Shortlist of someone not logged in: kept on this device only, merged into the account at login
 * (POST /me/shortlist/merge). Property ids only (no personal data); at most 50 so the value stays
 * within the secure store's size limit.
 */
const KEY = "nivasgo.device_shortlist";
const MAX = 50;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function deviceShortlist(): Promise<string[]> {
  try {
    const raw = (await SecureStore.getItemAsync(KEY)) ?? "";
    return raw.split(",").filter((id) => UUID.test(id));
  } catch {
    return [];
  }
}

async function save(ids: string[]): Promise<void> {
  try {
    if (ids.length) await SecureStore.setItemAsync(KEY, ids.slice(0, MAX).join(","));
    else await SecureStore.deleteItemAsync(KEY);
  } catch {
    // Storage unavailable: the heart still toggles on this screen.
  }
}

export async function setDeviceShortlisted(id: string, saved: boolean): Promise<void> {
  const ids = (await deviceShortlist()).filter((x) => x !== id);
  await save(saved ? [id, ...ids] : ids);
}

export async function clearDeviceShortlist(): Promise<void> {
  await save([]);
}
