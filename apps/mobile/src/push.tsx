import { registerPushToken, unregisterPushToken } from "@nivasgo/api-client";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import { router } from "expo-router";
import * as SecureStore from "expo-secure-store";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { Platform } from "react-native";
import { appPathFor, webHostOf } from "@/links";
import { fcmTokenOf } from "@/push-core";
import { useSession } from "@/session";

/**
 * Push notifications (docs/adr/0024).
 *
 * - The phone asks for permission only when the person taps "Get alerts on this phone" (Account and the
 *   owner's Today screen); if it was already granted, the token is registered silently after login.
 * - The native FCM token (Firebase Cloud Messaging, no Expo push service) is sent to POST /v1/me/push-tokens with
 *   the session: the API pushes only while that session lives. Logout unregisters it (and the API stops anyway
 *   once the session ends). A rotated token is registered again.
 * - A tapped notification opens the screen its link (or event) points to, through src/links.ts.
 * - Pushes need a build made with google-services.json (scripts/android-release.mjs); Expo Go, emulators and
 *   builds without it show "unsupported" and nothing else changes.
 */

const PUSH_KEY = "nivasgo.push_token";
const WEB_HOST = webHostOf(process.env.EXPO_PUBLIC_WEB_URL);

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

export type PushState = "unsupported" | "off" | "asking" | "on" | "denied";

/** The phone's FCM token; "denied" if the person said no; null when this phone or build cannot get one. */
async function deviceToken(ask: boolean): Promise<string | "denied" | null> {
  if (!Device.isDevice || Platform.OS !== "android") return null; // iOS would need APNs: not built yet
  await Notifications.setNotificationChannelAsync("default", {
    name: "NivasGo",
    // eslint-disable-next-line import/namespace -- exported by expo-notifications (tsc checks it); the rule misreads the re-export
    importance: Notifications.AndroidImportance.HIGH,
  });
  let { status } = await Notifications.getPermissionsAsync();
  if (status !== "granted" && ask) status = (await Notifications.requestPermissionsAsync()).status;
  if (status !== "granted") return status === "denied" ? "denied" : null;
  return fcmTokenOf(await Notifications.getDevicePushTokenAsync()); // throws without google-services.json
}

type PushValue = { state: PushState; enable: () => Promise<void> };
const PushContext = createContext<PushValue | null>(null);

/** Registers this phone for pushes after login (silently if allowed before; asks on "enable"). */
export function PushProvider({ children }: { children: ReactNode }) {
  const { user, withAuth, onLogout } = useSession();
  const [state, setState] = useState<PushState>(
    Device.isDevice && Platform.OS === "android" ? "off" : "unsupported",
  );

  const register = useCallback(
    async (ask: boolean) => {
      if (!user) return;
      if (ask) setState("asking");
      let token: string | "denied" | null = null;
      try {
        token = await deviceToken(ask);
      } catch {
        return setState("unsupported"); // a build without Firebase (no google-services.json)
      }
      if (token === "denied") return setState("denied");
      if (!token)
        return setState(Device.isDevice && Platform.OS === "android" ? "off" : "unsupported");
      const r = await withAuth((client) =>
        registerPushToken({ client, body: { token, platform: "android" } }),
      );
      if (r?.data) {
        await SecureStore.setItemAsync(PUSH_KEY, token);
        setState("on");
      } else setState("off");
    },
    [user, withAuth],
  );

  // FCM replaces a token now and then (reinstall, restore, long idle): tell the API the new one.
  useEffect(() => {
    if (!user || !Device.isDevice || Platform.OS !== "android") return;
    const sub = Notifications.addPushTokenListener(() => void register(false));
    return () => sub.remove();
  }, [user, register]);

  useEffect(() => {
    // Silent registration (ask=false) only sets state after awaiting the OS and the API.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (user) void register(false);
  }, [user, register]);

  // Logout: stop pushes to this phone for that account.
  useEffect(
    () =>
      onLogout(async (client) => {
        const token = await SecureStore.getItemAsync(PUSH_KEY);
        if (token) await unregisterPushToken({ client, body: { token } });
        await SecureStore.deleteItemAsync(PUSH_KEY);
      }),
    [onLogout],
  );

  usePushNavigation();
  return (
    <PushContext.Provider value={{ state, enable: () => register(true) }}>
      {children}
    </PushContext.Provider>
  );
}

export function usePush(): PushValue {
  const v = useContext(PushContext);
  if (!v) throw new Error("usePush must be used inside <PushProvider>");
  return v;
}

function open(data: unknown) {
  const d = (data ?? {}) as { url?: unknown; event?: unknown };
  const path = appPathFor(
    {
      url: typeof d.url === "string" ? d.url : null,
      event: typeof d.event === "string" ? d.event : null,
    },
    WEB_HOST,
  );
  if (path) router.push(path as never);
}

/** Opens the screen of a tapped notification (also the one that started the app). */
function usePushNavigation() {
  const last = Notifications.useLastNotificationResponse();
  useEffect(() => {
    if (last?.actionIdentifier === Notifications.DEFAULT_ACTION_IDENTIFIER) {
      open(last.notification.request.content.data);
      void Notifications.clearLastNotificationResponseAsync();
    }
  }, [last]);
}
