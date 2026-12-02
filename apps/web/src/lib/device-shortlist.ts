/**
 * The shortlist of a visitor who is not logged in: kept on this device only (localStorage), merged
 * into the account at login (POST /me/shortlist/merge). Property ids only; no personal data. Storage
 * can be unavailable (private mode, blocked site data), so every access is guarded.
 */
const KEY = "nivasgo-shortlist";
const EVENT = "nivasgo-shortlist-change";
const MAX = 100;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function deviceShortlist(): string[] {
  try {
    const raw = JSON.parse(window.localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(raw)
      ? raw.filter((x): x is string => typeof x === "string" && UUID.test(x))
      : [];
  } catch {
    return [];
  }
}

function save(ids: string[]): void {
  try {
    if (ids.length) window.localStorage.setItem(KEY, JSON.stringify(ids.slice(0, MAX)));
    else window.localStorage.removeItem(KEY);
  } catch {
    // Storage unavailable: the heart still toggles for this page view.
  }
  window.dispatchEvent(new Event(EVENT));
}

/** For useSyncExternalStore: the saved ids as one string ("" on the server). */
export function deviceShortlistSnapshot(): string {
  return deviceShortlist().join(",");
}

export function subscribeDeviceShortlist(onChange: () => void): () => void {
  window.addEventListener(EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

export function setDeviceShortlisted(id: string, saved: boolean): void {
  const ids = deviceShortlist().filter((x) => x !== id);
  save(saved ? [id, ...ids] : ids);
}

export function clearDeviceShortlist(): void {
  save([]);
}
