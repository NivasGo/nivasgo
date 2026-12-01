import { useEffect, useState } from "react";
import { checkApi, type ApiStatus } from "@nivasgo/api-client";

/**
 * Base URL of the NivasGo API. On a phone with Expo Go this must be your PC's LAN IP
 * (see apps/mobile/.env.example); "localhost" would be the phone itself.
 */
export const API_URL = process.env.EXPO_PUBLIC_API_URL ?? "http://localhost:8000";

/** GET /v1/health through the generated client. `null` while checking. */
export function useApiStatus(): ApiStatus | null {
  const [status, setStatus] = useState<ApiStatus | null>(null);
  useEffect(() => {
    let alive = true;
    checkApi(API_URL, { timeoutMs: 5000 }).then((s) => alive && setStatus(s));
    return () => {
      alive = false;
    };
  }, []);
  return status;
}
