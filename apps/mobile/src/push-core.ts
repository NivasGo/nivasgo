/** The FCM registration token out of expo-notifications' getDevicePushTokenAsync() result (Android: type "android"). */
export function fcmTokenOf(
  result: { type?: string; data?: unknown } | null | undefined,
): string | null {
  if (!result || result.type !== "android") return null;
  const token = result.data;
  return typeof token === "string" && /^[A-Za-z0-9_:.-]{20,4096}$/.test(token) ? token : null;
}

/**
 * The token a push-token event should register, or null to do nothing. getDevicePushTokenAsync() itself fires the
 * token listener, so re-registering on every event (and fetching the token again) loops forever; only a token that
 * differs from the one already sent for this session is new.
 */
export function rotatedToken(
  event: { type?: string; data?: unknown } | null | undefined,
  lastSent: string | null,
): string | null {
  const token = fcmTokenOf(event);
  return token && token !== lastSent ? token : null;
}
