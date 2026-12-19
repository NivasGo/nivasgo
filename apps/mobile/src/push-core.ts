/** The FCM registration token out of expo-notifications' getDevicePushTokenAsync() result (Android: type "android"). */
export function fcmTokenOf(
  result: { type?: string; data?: unknown } | null | undefined,
): string | null {
  if (!result || result.type !== "android") return null;
  const token = result.data;
  return typeof token === "string" && /^[A-Za-z0-9_:.-]{20,4096}$/.test(token) ? token : null;
}
