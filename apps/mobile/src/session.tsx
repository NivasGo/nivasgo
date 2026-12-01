import {
  createApiClient,
  logout as apiLogout,
  problemCode,
  refresh,
  requestOtp,
  retryAfter,
  verifyOtp,
  type Me,
} from "@nivasgo/api-client";
import type { Locale } from "@nivasgo/i18n";
import * as SecureStore from "expo-secure-store";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { API_URL } from "@/api";

/**
 * Mobile session: the refresh token lives in the OS keychain/keystore (expo-secure-store); the
 * 15-minute access token only in memory. On launch the refresh token is rotated for a new pair.
 */
const REFRESH_KEY = "nivasgo.refresh_token";

export type Failure = { code: string; retryAfter?: number };
type Session = {
  user: Me | null;
  ready: boolean;
  requestCode: (phone: string, language: Locale) => Promise<Failure | null>;
  verifyCode: (
    phone: string,
    code: string,
    acceptTerms: boolean,
    language: Locale,
  ) => Promise<Failure | null>;
  logout: () => Promise<void>;
};

const SessionContext = createContext<Session | null>(null);
const anonymous = () => createApiClient(API_URL);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<Me | null>(null);
  const [ready, setReady] = useState(false);
  const accessToken = useRef<string | null>(null);

  const adopt = useCallback(
    async (result: { access_token: string; refresh_token: string; me: Me }) => {
      accessToken.current = result.access_token;
      await SecureStore.setItemAsync(REFRESH_KEY, result.refresh_token, {
        keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
      });
      setUser(result.me);
    },
    [],
  );

  useEffect(() => {
    (async () => {
      const stored = await SecureStore.getItemAsync(REFRESH_KEY);
      if (stored) {
        const { data, error } = await refresh({
          client: anonymous(),
          body: { refresh_token: stored },
        });
        if (data) await adopt(data);
        else if (problemCode(error) !== "network_error")
          await SecureStore.deleteItemAsync(REFRESH_KEY);
      }
      setReady(true);
    })();
  }, [adopt]);

  const value = useMemo<Session>(
    () => ({
      user,
      ready,
      async requestCode(phone, language) {
        const { error } = await requestOtp({ client: anonymous(), body: { phone, language } });
        return error ? { code: problemCode(error), retryAfter: retryAfter(error) } : null;
      },
      async verifyCode(phone, code, acceptTerms, language) {
        const { data, error } = await verifyOtp({
          client: anonymous(),
          body: { phone, code, client: "mobile", accept_terms: acceptTerms, language },
        });
        if (!data) return { code: problemCode(error), retryAfter: retryAfter(error) };
        await adopt(data);
        return null;
      },
      async logout() {
        if (accessToken.current) {
          await apiLogout({ client: createApiClient(API_URL, undefined, accessToken.current) });
        }
        accessToken.current = null;
        await SecureStore.deleteItemAsync(REFRESH_KEY);
        setUser(null);
      },
    }),
    [user, ready, adopt],
  );
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): Session {
  const value = useContext(SessionContext);
  if (!value) throw new Error("useSession must be used inside <SessionProvider>");
  return value;
}
