import { createApiClient, problemCode, type Client } from "@nivasgo/api-client";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { API_URL } from "@/api";

export const publicApi: Client = createApiClient(API_URL);

type Result<T> = { data?: T; error?: unknown };

/** Fetch with loading / error / reload. `key` re-runs it; stale responses are ignored. */
export function useApi<T>(fn: () => Promise<Result<T>>, key: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  const latest = useRef(fn);
  useEffect(() => {
    latest.current = fn; // effects run in order: this updates before the fetch below
  });

  useEffect(() => {
    let alive = true;
    latest.current().then(
      (r) => {
        if (!alive) return;
        if (r.data !== undefined) {
          setData(r.data);
          setError(null);
        } else setError(problemCode(r.error));
        setLoading(false);
      },
      () => {
        if (!alive) return;
        setError("network_error");
        setLoading(false);
      },
    );
    return () => {
      alive = false;
    };
  }, [key, tick]);

  const reload = useCallback(() => {
    setLoading(true);
    setTick((x) => x + 1);
  }, []);
  return { data, error, loading, reload };
}

type CityValue = { city: string; setCity: (slug: string) => void };
const CityContext = createContext<CityValue | null>(null);

/** The city being browsed (Hyderabad by default). */
export function CityProvider({ children }: { children: ReactNode }) {
  const [city, setCity] = useState("hyderabad");
  return <CityContext.Provider value={{ city, setCity }}>{children}</CityContext.Provider>;
}

export function useCity(): CityValue {
  const v = useContext(CityContext);
  if (!v) throw new Error("useCity must be used inside <CityProvider>");
  return v;
}
