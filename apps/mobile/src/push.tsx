import { registerPushToken, unregisterPushToken } from "@nivasgo/api-client";
import * as Notifications from "expo-notifications";
import { router } from "expo-router";
import * as SecureStore from "expo-secure-store";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { AppState, Linking, Platform } from "react-native";
import { appPathFor, webHostOf } from "@/links";
import { fcmTokenOf, rotatedToken } from "@/push-core";
import { useSession } from "@/session";

/**
 * Push notifications (docs/adr/0024).
 *
 * - The phone asks for permission only when the person taps "Get alerts on this phone" (Account and the
 *   owner's Today screen, also after a "no"); if Android no longer shows its prompt, the tap opens NivasGo's
 *   phone settings. If permission was already granted, the token is registered silently after login, at every
 *   start and whenever the app comes back to the front without alerts on (e.g. from those settings).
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
  // Android only (iOS would need APNs: not built yet). Emulators with Google Play services get FCM tokens too.
  if (Platform.OS !== "android") return null;
  await Notifications.setNotificationChannelAsync("default", {
    name: "NivasGo",
    // eslint-disable-next-line import/namespace -- exported by expo-notifications (tsc checks it); the rule misreads the re-export
    importance: Notifications.AndroidImportance.HIGH,
  });
  let { status } = await Notifications.getPermissionsAsync();
  if (status !== "granted" && ask) {
    const answer = await Notifications.requestPermissionsAsync();
    status = answer.status;
    // After a "no" (twice) Android stops showing the prompt: the phone's settings are the only way left.
    if (status !== "granted" && !answer.canAskAgain) await Linking.openSettings();
  }
  if (status !== "granted") return status === "denied" ? "denied" : null;
  return fcmTokenOf(await Notifications.getDevicePushTokenAsync()); // throws without google-services.json
}

type PushValue = { state: PushState; enable: () => Promise<void> };
const PushContext = createContext<PushValue | null>(null);

/** Registers this phone for pushes after login (silently if allowed before; asks on "enable"). */
export function PushProvider({ children }: { children: ReactNode }) {
  const { user, withAuth, onLogout } = useSession();
  const [state, setState] = useState<PushState>(Platform.OS === "android" ? "off" : "unsupported");

  /** The token last sent to the API for this login; a token event carrying the same one is ignored. */
  const sent = useRef<string | null>(null);

  const send = useCallback(
    async (token: string) => {
      sent.current = token; // before the call: the event our own fetch fires must not send it twice
      const r = await withAuth((client) =>
        registerPushToken({ client, body: { token, platform: "android" } }),
      );
      if (r?.data) {
        await SecureStore.setItemAsync(PUSH_KEY, token);
        setState("on");
      } else {
        sent.current = null;
        setState("off");
      }
    },
    [withAuth],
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
      if (!token) return setState(Platform.OS === "android" ? "off" : "unsupported");
      await send(token);
    },
    [user, send],
  );

  // FCM replaces a token now and then (reinstall, restore, long idle): tell the API the new one. Fetching the token
  // (deviceToken) fires this listener too, so it sends the event's token, and only when it is not the one just sent;
  // calling register() here looped forever (fetch → event → fetch) and starved the app.
  useEffect(() => {
    if (!user || Platform.OS !== "android") return;
    const sub = Notifications.addPushTokenListener((event) => {
      const token = rotatedToken(event, sent.current);
      if (token) void send(token);
    });
    return () => sub.remove();
  }, [user, send]);

  // Back to the front without alerts on (e.g. from the phone's settings): register if permission is there now.
  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
  }, [state]);
  useEffect(() => {
    if (!user || Platform.OS !== "android") return;
    const sub = AppState.addEventListener("change", (next) => {
      if (next === "active" && (stateRef.current === "off" || stateRef.current === "denied")) {
        void register(false);
      }
    });
    return () => sub.remove();
  }, [user, register]);

  useEffect(() => {
    sent.current = null; // a new login registers its token again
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
