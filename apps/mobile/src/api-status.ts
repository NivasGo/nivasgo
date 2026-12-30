import { checkApi, type ApiStatus } from "@nivasgo/api-client";
import { useEffect, useState } from "react";
import { AppState } from "react-native";
import { API_URL } from "@/api";

/** Waits before checking again while the API can't be reached: soon at first, then less often. */
export const RECHECK_MS = [2000, 5000, 10000, 30000] as const;

/**
 * GET /v1/health through the generated client. `null` while checking. A failed check is tried again (RECHECK_MS) and
 * whenever the app comes back to the foreground: one check at launch used to stick on "API not reachable" for as long
 * as the screen stayed open when it ran before the network was up (first launch on a phone, iOS's local network
 * prompt, a phone just woken), although logging in then worked.
 */
export function useApiStatus(): ApiStatus | null {
  const [status, setStatus] = useState<ApiStatus | null>(null);
  useEffect(() => {
    let alive = true;
    let failures = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = () => {
      clearTimeout(timer);
      void checkApi(API_URL, { timeoutMs: 5000 }).then((s) => {
        if (!alive) return;
        setStatus(s);
        if (s.state === "connected") failures = 0;
        else timer = setTimeout(check, RECHECK_MS[Math.min(failures++, RECHECK_MS.length - 1)]);
      });
    };
    check();
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") check();
    });
    return () => {
      alive = false;
      clearTimeout(timer);
      sub.remove();
    };
  }, []);
  return status;
}
