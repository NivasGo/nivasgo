import { apiLanguage } from "@nivasgo/i18n";
import {
  authOptions,
  createApiClient,
  finishSignup,
  forgotPassword as forgotPasswordApi,
  logout as apiLogout,
  logoutWithRefreshToken,
  me as getMe,
  mergeShortlist,
  passwordLogin as passwordLoginApi,
  problemCode,
  reauthenticate,
  refresh,
  requestBookingAsGuest,
  requestOtp,
  requestVisitAsGuest,
  resendVerifyLink as resendVerifyLinkApi,
  resetPassword as resetPasswordApi,
  resetPasswordWithCode,
  retryAfter,
  sendReauthCode as sendReauthCodeApi,
  signUp as signUpApi,
  verifyOtp,
  type BookingIn,
  type Client,
  type Me,
  type VisitIn,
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
import { deviceHeader } from "@/device-id";
import { clearDeviceShortlist, deviceShortlist } from "@/device-shortlist";
import { deleteAllPhotos, queue } from "@/vault";
import {
  endSession,
  refreshAnswer,
  sessionEnded,
  sessionEnds,
  type SessionEnd,
} from "@/vault-core";

/**
 * Mobile session (docs/adr/0024): the refresh token lives in the OS keychain/keystore (expo-secure-store,
 * this device only); the 15-minute access token only in memory. On launch the refresh token is rotated for
 * a new pair.
 *
 * - One refresh at a time: parallel calls that find the access token expired share one rotation (two
 *   rotations of the same refresh token would look like token theft and end the session).
 * - No network is not a logout: the owner keeps working (actions queue, src/offline.tsx) and the refresh is
 *   tried again later. Only a refusal from the API ends the session on the phone.
 * - X-Operator-Id: for people who work for more than one operator, the one chosen in owner mode.
 * - Logout runs the registered hooks first (stop pushes to this phone), then ends the session on the server
 *   and removes the refresh token from the keychain.
 * - Any end of the session the app learns of (logout, a refresh the API refuses, the owner/warden role
 *   removed) clears the encrypted offline queue and its photos (src/vault-core.ts `endSession`).
 */
const REFRESH_KEY = "nivasgo.refresh_token";
// The last /me, so an owner who opens the app with no network still sees owner mode (queued actions wait
// for the network). Kept in the keychain with the refresh token and removed at logout.
const ME_KEY = "nivasgo.me";

export type Failure = { code: string; retryAfter?: number };
export type Finish = { token: string };
type Session = {
  user: Me | null;
  ready: boolean;
  /** MOBILE_LOGIN_ENABLED (GET /v1/auth/options): mobile login, mobile sign-up and SMS codes are on. Off (the
   * default, and until the API answers) the app offers email + password only (docs/adr/0036 §2). */
  mobileLogin: boolean;
  /**
   * Sign up by email (docs/adr/0036 §4). A new account is signed in at once; an email that already has one is
   * told by email instead and nobody is signed in. The screen says "Check your email" either way.
   */
  signUp: (input: {
    name: string;
    email: string;
    phone: string;
    password: string;
    acceptTerms: boolean;
    language: Locale;
    businessName?: string;
  }) => Promise<Failure | null>;
  /** "Resend link": a new verify link to the signed-in account's email (3 per 15 minutes). */
  resendVerifyLink: () => Promise<Failure | null>;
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
  /** Mobile or email + password (no SMS); anything wrong is the same "… or password is incorrect". */
  passwordLogin: (
    id: { phone: string } | { email: string },
    password: string,
  ) => Promise<Failure | null>;
  /** "Forgot password?": a reset link to the email, or a 6-digit code to the mobile. Same answer either way. */
  forgotPassword: (
    id: { phone: string } | { email: string },
    language: Locale,
  ) => Promise<Failure | null>;
  /** A new password from the emailed link's token (single use, 30 minutes). Nobody is logged in after. */
  resetWithLink: (token: string, password: string) => Promise<Failure | null>;
  /** A new password with the code sent to the mobile; logs in on success. */
  resetWithCode: (phone: string, code: string, password: string) => Promise<Failure | null>;
  finishAccount: (input: {
    token: string;
    name: string;
    email?: string;
    password?: string;
    acceptTerms: boolean;
    language: Locale;
  }) => Promise<Failure | null>;
  /**
   * A guest's request (docs/adr/0036 §6): it waits until the guest opens the link emailed to them; nobody is
   * signed in. The same answer whether or not the email has an account.
   */
  guestRequest: (
    input: { phone: string; name: string; email: string; acceptTerms: boolean; language: Locale },
    request: { visit: VisitIn } | { booking: BookingIn },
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
  /** The operator owner mode acts for (sent as X-Operator-Id); null: the person's only operator. */
  operatorId: string | null;
  setOperatorId: (id: string | null) => void;
  /** Run before logout (e.g. stop pushes to this phone). Returns an unsubscribe. */
  onLogout: (hook: (client: Client) => Promise<void>) => () => void;
  /** Run on any end of the session: logout, refused refresh, role removed. Returns an unsubscribe. */
  onSessionEnd: (hook: (why: SessionEnd) => Promise<void>) => () => void;
};

const SessionContext = createContext<Session | null>(null);
const anonymous = () => createApiClient(API_URL);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<Me | null>(null);
  const [ready, setReady] = useState(false);
  const [mobileLogin, setMobileLogin] = useState(false);
  useEffect(() => {
    authOptions({ client: anonymous() })
      .then(({ data }) => setMobileLogin(data?.mobile_login === true))
      .catch(() => undefined); // offline: email + password only
  }, []);
  const [operatorId, setOperatorId] = useState<string | null>(null);
  const accessToken = useRef<string | null>(null);
  const refreshing = useRef<Promise<string | "offline" | null> | null>(null);
  const logoutHooks = useRef(new Set<(client: Client) => Promise<void>>());
  const ends = useRef(sessionEnds());
  const userRef = useRef<Me | null>(null);
  /** Who is signed in now; when an update removes the owner/warden role, the session's queue ends. */
  const setMe = useCallback(async (next: Me | null) => {
    const before = userRef.current;
    userRef.current = next;
    setUser(next);
    if (sessionEnded(before, next, "ok") === "role_removed" && next) {
      await endSession(queue, ends.current, "role_removed", next.id, deleteAllPhotos);
    }
  }, []);
  /** The API refused the refresh token (revoked, expired, reused): the session is over on this phone. */
  const refused = useCallback(async () => {
    const cached = await SecureStore.getItemAsync(ME_KEY).catch(() => null);
    const id = userRef.current?.id ?? (cached ? (JSON.parse(cached) as Me).id : null);
    await endSession(queue, ends.current, "revoked", id, deleteAllPhotos);
    accessToken.current = null;
    await SecureStore.deleteItemAsync(REFRESH_KEY);
    await SecureStore.deleteItemAsync(ME_KEY);
    userRef.current = null;
    setUser(null);
  }, []);
  const operatorRef = useRef<string | null>(null);
  useEffect(() => {
    operatorRef.current = operatorId;
  }, [operatorId]);

  const authed = useCallback((token: string): Client => {
    const client = createApiClient(API_URL, undefined, token);
    if (operatorRef.current) {
      client.setConfig({
        headers: { Authorization: `Bearer ${token}`, "X-Operator-Id": operatorRef.current },
      });
    }
    return client;
  }, []);

  const adopt = useCallback(
    async (result: { access_token: string; refresh_token: string; me: Me }) => {
      accessToken.current = result.access_token;
      await SecureStore.setItemAsync(REFRESH_KEY, result.refresh_token, {
        keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
      });
      await setMe(result.me);
      await SecureStore.setItemAsync(ME_KEY, JSON.stringify(result.me), {
        keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
      }).catch(() => undefined);
      // Listings saved on this device before login join the account's shortlist.
      const ids = await deviceShortlist();
      if (ids.length) {
        const client = createApiClient(API_URL, undefined, result.access_token);
        const { data } = await mergeShortlist({ client, body: { property_ids: ids } });
        if (data) await clearDeviceShortlist();
      }
    },
    [setMe],
  );

  /**
   * A new access token from the stored refresh token; one rotation at a time, shared by all callers, the launch
   * included. A screen opened by a link at launch (an owner's request link) asks for data before the launch
   * rotation has finished: two rotations of one refresh token look like reuse, the API refuses the second, and the
   * phone was logged out.
   */
  const refreshAccess = useCallback((): Promise<string | "offline" | null> => {
    if (!refreshing.current) {
      refreshing.current = (async () => {
        const stored = await SecureStore.getItemAsync(REFRESH_KEY);
        if (!stored) return null;
        const { data, error } = await refresh({
          client: anonymous(),
          body: { refresh_token: stored },
        });
        if (data) {
          await adopt(data);
          return data.access_token;
        }
        if (refreshAnswer(false, problemCode(error)) === "offline") return "offline";
        await refused();
        return null;
      })().finally(() => {
        refreshing.current = null;
      });
    }
    return refreshing.current;
  }, [adopt, refused]);

  useEffect(() => {
    (async () => {
      if (await SecureStore.getItemAsync(REFRESH_KEY)) {
        // Through the shared rotation: never a second rotation beside a screen's first call.
        if ((await refreshAccess()) === "offline") {
          const cached = await SecureStore.getItemAsync(ME_KEY);
          if (cached) {
            userRef.current = JSON.parse(cached) as Me; // offline start; refreshed on the next call
            setUser(userRef.current);
          }
        }
      }
      setReady(true);
    })();
  }, [refreshAccess]);

  const withAuth = useCallback(
    async <T,>(fn: (client: Client) => Promise<T & { error?: unknown }>): Promise<T | null> => {
      // No network while refreshing: answer like a failed call (the offline queue waits and retries).
      const offline = { error: { code: "network_error" } } as unknown as T;
      const current = accessToken.current ?? (await refreshAccess()); // e.g. the app started offline
      if (current === "offline") return offline;
      if (!current) return null;
      let result = await fn(authed(current));
      const code = result.error ? problemCode(result.error) : null;
      if (code === "token_expired" || code === "unauthenticated") {
        const token = await refreshAccess();
        if (token === "offline") return offline;
        if (!token) return null;
        result = await fn(authed(token));
      }
      return result;
    },
    [authed, refreshAccess],
  );

  const value = useMemo<Session>(
    () => ({
      user,
      ready,
      mobileLogin,
      async signUp(input) {
        const { data, error } = await signUpApi({
          client: anonymous(),
          headers: await deviceHeader(),
          body: {
            name: input.name,
            email: input.email.trim().toLowerCase(),
            phone: input.phone,
            password: input.password,
            accept_terms: input.acceptTerms,
            language: apiLanguage(input.language),
            client: "mobile",
            business_name: input.businessName?.trim() || null,
          },
        });
        if (!data) return { code: problemCode(error), retryAfter: retryAfter(error) };
        if (data.auth) await adopt(data.auth);
        return null;
      },
      async resendVerifyLink() {
        const r = await withAuth((client) => resendVerifyLinkApi({ client }));
        if (!r) return { code: "unauthenticated" };
        return r.error ? { code: problemCode(r.error), retryAfter: retryAfter(r.error) } : null;
      },
      async requestCode(phone, language) {
        const { error } = await requestOtp({
          client: anonymous(),
          body: { phone, language: apiLanguage(language) },
        });
        return error ? { code: problemCode(error), retryAfter: retryAfter(error) } : null;
      },
      async verifyCode({ phone, code, acceptTerms, language, profile }) {
        const { data, error } = await verifyOtp({
          client: anonymous(),
          headers: await deviceHeader(),
          body: {
            phone,
            code,
            client: "mobile",
            accept_terms: acceptTerms,
            language: apiLanguage(language),
            profile: profile
              ? {
                  name: profile.name,
                  email: profile.email || null,
                  password: profile.password || null,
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
      async passwordLogin(id, password) {
        const ident =
          "phone" in id ? { phone: id.phone } : { email: id.email.trim().toLowerCase() };
        const { data, error } = await passwordLoginApi({
          client: anonymous(),
          headers: await deviceHeader(),
          body: { ...ident, password, client: "mobile" },
        });
        if (!data) return { code: problemCode(error), retryAfter: retryAfter(error) };
        await adopt(data);
        return null;
      },
      async forgotPassword(id, language) {
        const body =
          "phone" in id
            ? { phone: id.phone, language: apiLanguage(language) }
            : { email: id.email.trim().toLowerCase(), language: apiLanguage(language) };
        const { error } = await forgotPasswordApi({ client: anonymous(), body });
        return error ? { code: problemCode(error), retryAfter: retryAfter(error) } : null;
      },
      async resetWithLink(token, password) {
        const { error } = await resetPasswordApi({
          client: anonymous(),
          body: { token, password },
        });
        return error ? { code: problemCode(error), retryAfter: retryAfter(error) } : null;
      },
      async resetWithCode(phone, code, password) {
        const { data, error } = await resetPasswordWithCode({
          client: anonymous(),
          headers: await deviceHeader(),
          body: { phone, code, password, client: "mobile" },
        });
        if (!data) return { code: problemCode(error), retryAfter: retryAfter(error) };
        await adopt(data);
        return null;
      },
      async finishAccount(input) {
        const { data, error } = await finishSignup({
          client: anonymous(),
          headers: await deviceHeader(),
          body: {
            signup_token: input.token,
            name: input.name,
            client: "mobile",
            language: apiLanguage(input.language),
            accept_terms: input.acceptTerms,
            email: input.email || null,
            password: input.password || null,
          },
        });
        if (!data) return { code: problemCode(error), retryAfter: retryAfter(error) };
        await adopt(data);
        return null;
      },
      async guestRequest(input, request) {
        const guest = {
          name: input.name,
          email: input.email.trim().toLowerCase(),
          phone: input.phone,
          accept_terms: input.acceptTerms,
          language: apiLanguage(input.language),
          client: "mobile" as const, // the app has no Turnstile widget (the API exempts it)
        };
        const client = anonymous();
        const sent =
          "visit" in request
            ? await requestVisitAsGuest({ client, body: { ...request.visit, guest } })
            : await requestBookingAsGuest({ client, body: { ...request.booking, guest } });
        return sent.error
          ? { code: problemCode(sent.error), retryAfter: retryAfter(sent.error) }
          : null;
      },
      withAuth,
      operatorId,
      setOperatorId,
      onLogout(hook) {
        logoutHooks.current.add(hook);
        return () => {
          logoutHooks.current.delete(hook);
        };
      },
      onSessionEnd: (hook) => ends.current.on(hook),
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
        if (r?.data) await setMe(r.data);
      },
      async logout() {
        if (accessToken.current) {
          const client = createApiClient(API_URL, undefined, accessToken.current);
          for (const hook of [...logoutHooks.current]) {
            await hook(client).catch(() => undefined); // best effort: logging out must always work
          }
          await apiLogout({ client }).catch(() => undefined);
        }
        // The access token may have expired: the stored refresh token still ends the session on the server.
        const refresh = await SecureStore.getItemAsync(REFRESH_KEY).catch(() => null);
        if (refresh) {
          await logoutWithRefreshToken({
            client: anonymous(),
            body: { refresh_token: refresh },
          }).catch(() => undefined);
        }
        await endSession(
          queue,
          ends.current,
          "logout",
          userRef.current?.id ?? null,
          deleteAllPhotos,
        );
        accessToken.current = null;
        await SecureStore.deleteItemAsync(REFRESH_KEY);
        await SecureStore.deleteItemAsync(ME_KEY);
        setOperatorId(null);
        userRef.current = null;
        setUser(null);
      },
    }),
    [user, ready, mobileLogin, adopt, withAuth, operatorId, setMe],
  );
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): Session {
  const value = useContext(SessionContext);
  if (!value) throw new Error("useSession must be used inside <SessionProvider>");
  return value;
}
