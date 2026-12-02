import {
  createApiClient,
  finishSignup,
  logout as apiLogout,
  me as getMe,
  mergeShortlist,
  passwordLogin as passwordLoginApi,
  problemCode,
  reauthenticate,
  refresh,
  requestOtp,
  retryAfter,
  sendReauthCode as sendReauthCodeApi,
  verifyOtp,
  type Client,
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
import { clearDeviceShortlist, deviceShortlist } from "@/device-shortlist";

/**
 * Mobile session: the refresh token lives in the OS keychain/keystore (expo-secure-store); the
 * 15-minute access token only in memory. On launch the refresh token is rotated for a new pair.
 */
const REFRESH_KEY = "nivasgo.refresh_token";

export type Failure = { code: string; retryAfter?: number };
export type Finish = { token: string };
type Session = {
  user: Me | null;
  ready: boolean;
  /** A code to a mobile; the same answer whether or not an account exists. */
  requestCode: (phone: string, language: Locale) => Promise<Failure | null>;
  /** null: logged in. { finish }: no account yet, go to "Finish creating your account". */
  verifyCode: (input: {
    phone: string;
    code: string;
    acceptTerms: boolean;
    language: Locale;
    profile?: { name: string; email?: string; password?: string };
  }) => Promise<Failure | { finish: Finish } | null>;
  /** Email + password; anything wrong is "Email or password is incorrect". */
  passwordLogin: (email: string, password: string) => Promise<Failure | null>;
  finishAccount: (input: {
    token: string;
    name: string;
    email?: string;
    password?: string;
    acceptTerms: boolean;
    language: Locale;
  }) => Promise<Failure | null>;
  /**
   * A guest's request: verify the mobile (creating or reusing its account), send the request with that
   * session, then end the session at once. Nothing is kept on the device.
   */
  guestRequest: (
    input: {
      phone: string;
      code: string;
      name: string;
      email: string;
      acceptTerms: boolean;
      language: Locale;
    },
    send: (client: Client) => Promise<{ data?: unknown; error?: unknown }>,
  ) => Promise<Failure | null>;
  logout: () => Promise<void>;
  /** "Confirm it's you" (docs/adr/0022): a code to the account's own mobile (never another number). */
  sendReauthCode: () => Promise<Failure | null>;
  /** "Confirm it's you" with the password or that code; sensitive changes are then allowed for 10 minutes. */
  reauth: (proof: { password: string } | { phoneCode: string }) => Promise<Failure | null>;
  /** Reload the logged-in user (after changing the password or contact details). */
  refreshMe: () => Promise<void>;
  /** An authenticated client; refreshes the access token once if it expired. Null when logged out. */
  withAuth: <T>(fn: (client: Client) => Promise<T & { error?: unknown }>) => Promise<T | null>;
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
      // Listings saved on this device before login join the account's shortlist.
      const ids = await deviceShortlist();
      if (ids.length) {
        const client = createApiClient(API_URL, undefined, result.access_token);
        const { data } = await mergeShortlist({ client, body: { property_ids: ids } });
        if (data) await clearDeviceShortlist();
      }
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

  const withAuth = useCallback(
    async <T,>(fn: (client: Client) => Promise<T & { error?: unknown }>): Promise<T | null> => {
      if (!accessToken.current) return null;
      let result = await fn(createApiClient(API_URL, undefined, accessToken.current));
      const code = result.error ? problemCode(result.error) : null;
      if (code === "token_expired" || code === "unauthenticated") {
        const stored = await SecureStore.getItemAsync(REFRESH_KEY);
        if (!stored) return null;
        const { data } = await refresh({ client: anonymous(), body: { refresh_token: stored } });
        if (!data) {
          accessToken.current = null;
          setUser(null);
          return null;
        }
        await adopt(data);
        result = await fn(createApiClient(API_URL, undefined, data.access_token));
      }
      return result;
    },
    [adopt],
  );

  const value = useMemo<Session>(
    () => ({
      user,
      ready,
      async requestCode(phone, language) {
        const { error } = await requestOtp({ client: anonymous(), body: { phone, language } });
        return error ? { code: problemCode(error), retryAfter: retryAfter(error) } : null;
      },
      async verifyCode({ phone, code, acceptTerms, language, profile }) {
        const { data, error } = await verifyOtp({
          client: anonymous(),
          body: {
            phone,
            code,
            client: "mobile",
            accept_terms: acceptTerms,
            language,
            profile: profile
              ? {
                  name: profile.name,
                  email: profile.email || null,
                  password: profile.email ? profile.password || null : null,
                  purpose: "signup",
                }
              : null,
          },
        });
        if (!data) return { code: problemCode(error), retryAfter: retryAfter(error) };
        if (data.auth) {
          await adopt(data.auth);
          return null;
        }
        if (data.signup) return { finish: { token: data.signup.signup_token } };
        return { code: "generic" };
      },
      async passwordLogin(email, password) {
        const { data, error } = await passwordLoginApi({
          client: anonymous(),
          body: { email: email.trim().toLowerCase(), password, client: "mobile" },
        });
        if (!data) return { code: problemCode(error), retryAfter: retryAfter(error) };
        await adopt(data);
        return null;
      },
      async finishAccount(input) {
        const { data, error } = await finishSignup({
          client: anonymous(),
          body: {
            signup_token: input.token,
            name: input.name,
            client: "mobile",
            language: input.language,
            accept_terms: input.acceptTerms,
            email: input.email || null,
            password: input.email ? input.password || null : null,
          },
        });
        if (!data) return { code: problemCode(error), retryAfter: retryAfter(error) };
        await adopt(data);
        return null;
      },
      async guestRequest(input, send) {
        const { data, error } = await verifyOtp({
          client: anonymous(),
          body: {
            phone: input.phone,
            code: input.code,
            client: "mobile",
            accept_terms: input.acceptTerms,
            language: input.language,
            profile: { name: input.name, email: input.email, purpose: "guest" },
          },
        });
        if (!data?.auth) return { code: data ? "generic" : problemCode(error) };
        const client = createApiClient(API_URL, undefined, data.auth.access_token);
        try {
          const sent = await send(client);
          return sent.error ? { code: problemCode(sent.error) } : null;
        } finally {
          await apiLogout({ client });
        }
      },
      withAuth,
      async sendReauthCode() {
        const r = await withAuth((client) => sendReauthCodeApi({ client }));
        if (!r) return { code: "unauthenticated" };
        return r.error ? { code: problemCode(r.error), retryAfter: retryAfter(r.error) } : null;
      },
      async reauth(proof) {
        const r = await withAuth((client) =>
          reauthenticate({
            client,
            body:
              "password" in proof
                ? { password: proof.password, phone_code: null }
                : { password: null, phone_code: proof.phoneCode },
          }),
        );
        if (!r) return { code: "unauthenticated" };
        return r.error ? { code: problemCode(r.error), retryAfter: retryAfter(r.error) } : null;
      },
      async refreshMe() {
        const r = await withAuth((client) => getMe({ client }));
        if (r?.data) setUser(r.data);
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
    [user, ready, adopt, withAuth],
  );
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): Session {
  const value = useContext(SessionContext);
  if (!value) throw new Error("useSession must be used inside <SessionProvider>");
  return value;
}
