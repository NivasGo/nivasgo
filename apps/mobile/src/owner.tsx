import AsyncStorage from "@react-native-async-storage/async-storage";
import { listProperties, requestsWaiting, type PropertySummary } from "@nivasgo/api-client";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useSession } from "@/session";

/**
 * Owner mode: which PG the screens show, and what this person may do there. The API decides access
 * (operator-scoped, 404 for others); this only hides what the role can't use. Staff see the bed map with
 * first names only, never personal data; wardens everything but money owners alone may record (booking
 * amount received). The chosen PG is remembered on the phone (its id only).
 */

export type OpsRole = "owner" | "warden" | "staff";
const PICK_KEY = "nivasgo.owner.property";

type OwnerValue = {
  properties: PropertySummary[] | null;
  property: PropertySummary | null;
  choose: (id: string) => void;
  role: OpsRole | null;
  error: string | null;
  reload: () => void;
  /** Requests waiting for an answer (the Residents tab's badge); null for staff and until loaded. */
  waiting: number | null;
  refreshWaiting: () => void;
};

const OwnerContext = createContext<OwnerValue | null>(null);

export function OwnerProvider({ children }: { children: ReactNode }) {
  const { user, withAuth, setOperatorId } = useSession();
  const [properties, setProperties] = useState<PropertySummary[] | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    AsyncStorage.getItem(PICK_KEY).then((id) => id && setPicked(id));
  }, []);

  useEffect(() => {
    if (!user) return;
    let alive = true;
    withAuth((client) => listProperties({ client })).then((r) => {
      if (!alive) return;
      if (r?.data) {
        setProperties(r.data);
        setError(null);
      } else setError((r?.error as { code?: string } | undefined)?.code ?? "network_error");
    });
    return () => {
      alive = false;
    };
  }, [user, withAuth, tick]);

  const property = useMemo(
    () => properties?.find((p) => p.id === picked) ?? properties?.[0] ?? null,
    [properties, picked],
  );

  // People who work for several operators: send X-Operator-Id for the chosen PG's operator.
  const operators = new Set(
    (user?.grants ?? []).filter((g) => g.operator_id).map((g) => g.operator_id as string),
  );
  const multi = operators.size > 1;
  useEffect(() => {
    setOperatorId(multi && property ? property.operator_id : null);
  }, [multi, property, setOperatorId]);

  const role = useMemo<OpsRole | null>(() => {
    const roles = (user?.grants ?? [])
      .filter((g) => !property || g.operator_id === property.operator_id)
      .map((g) => g.role);
    return roles.includes("owner")
      ? "owner"
      : roles.includes("warden")
        ? "warden"
        : roles.includes("staff")
          ? "staff"
          : null;
  }, [user, property]);

  // The Residents tab's badge (Srini, 2026-12-07): the same requests as the Requests screen (all of this
  // person's properties). Owners and wardens only; staff get no count at all.
  const [count, setCount] = useState<number | null>(null);
  const [waitTick, setWaitTick] = useState(0);
  const manage = role === "owner" || role === "warden";
  const waiting = user && manage ? count : null;
  useEffect(() => {
    if (!user || !manage) return;
    let alive = true;
    withAuth((client) => requestsWaiting({ client })).then((r) => {
      if (alive && r?.data) setCount(r.data.waiting);
    });
    return () => {
      alive = false;
    };
  }, [user, manage, withAuth, waitTick, property]);
  const refreshWaiting = useCallback(() => setWaitTick((x) => x + 1), []);

  const choose = useCallback((id: string) => {
    setPicked(id);
    void AsyncStorage.setItem(PICK_KEY, id);
  }, []);

  const value = useMemo(
    () => ({
      properties,
      property,
      choose,
      role,
      error,
      reload: () => setTick((x) => x + 1),
      waiting,
      refreshWaiting,
    }),
    [properties, property, choose, role, error, waiting, refreshWaiting],
  );
  return <OwnerContext.Provider value={value}>{children}</OwnerContext.Provider>;
}

export function useOwner(): OwnerValue {
  const v = useContext(OwnerContext);
  if (!v) throw new Error("useOwner must be used inside <OwnerProvider>");
  return v;
}

/** True for people who may see residents' details and money (owner, warden). */
export const canSeeResidents = (role: OpsRole | null) => role === "owner" || role === "warden";
