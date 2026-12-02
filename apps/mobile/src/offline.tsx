import AsyncStorage from "@react-native-async-storage/async-storage";
import NetInfo from "@react-native-community/netinfo";
import {
  addCctvCheck,
  completeUpload,
  confirmVacancy,
  createUpload,
  giveNotice,
  ownerMarkBookingPaid,
  problemCode,
  recordPayment,
  setPoliceVerification,
  type Client,
} from "@nivasgo/api-client";
import * as Crypto from "expo-crypto";
import { Directory, File, Paths } from "expo-file-system";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { AppState } from "react-native";
import {
  classify,
  dismiss as dismissItem,
  enqueue,
  flush,
  type Outcome,
  type QueuedOp,
  type QueueItem,
} from "@/queue-core";
import { useSession } from "@/session";

/**
 * The owner's offline queue (docs/adr/0024; rules in src/queue-core.ts). `run()` sends an action now when
 * it can; with no network it is queued on the phone (AsyncStorage, per account) and sent when the network
 * is back, when the app comes to the foreground, or on "Send now". Every action carries an Idempotency-Key,
 * so a repeat is done once by the API. Logout discards the queue (and its photos) after a warning.
 */

const keyFor = (userId: string) => `nivasgo.queue.${userId}`;
const PHOTOS = () => new Directory(Paths.document, "queued-photos");

type Result = { data?: unknown; error?: unknown; response?: Response };

async function call(
  withAuth: <T>(fn: (c: Client) => Promise<T & { error?: unknown }>) => Promise<T | null>,
  fn: (c: Client) => Promise<Result>,
): Promise<Outcome> {
  const r = await withAuth(fn).catch(() => ({ error: { code: "network_error" } }) as Result);
  if (!r) return { ok: false, code: "unauthenticated", retry: true }; // logged out meanwhile: keep it
  if (r.data !== undefined && !r.error) return { ok: true };
  return classify(r.response?.status, problemCode(r.error));
}

/** Performs one queued action against the API, with its Idempotency-Key. */
async function send(withAuth: Parameters<typeof call>[0], item: QueueItem): Promise<Outcome> {
  const headers = { "Idempotency-Key": item.key };
  const op = item.op;
  switch (op.kind) {
    case "record_payment":
      return call(withAuth, (client) =>
        recordPayment({
          client,
          headers,
          body: {
            stay_id: op.stayId,
            amount_paise: op.amountPaise,
            method: op.method,
            external_ref: op.ref,
          },
        }),
      );
    case "police_verification":
      return call(withAuth, (client) =>
        setPoliceVerification({
          client,
          headers,
          path: { stay_id: op.stayId },
          body: { status: op.status },
        }),
      );
    case "notice":
      return call(withAuth, (client) =>
        giveNotice({
          client,
          headers,
          path: { stay_id: op.stayId },
          body: { expected_move_out_date: op.date },
        }),
      );
    case "confirm_vacancy":
      return call(withAuth, (client) =>
        confirmVacancy({ client, headers, path: { property_id: op.propertyId } }),
      );
    case "mark_booking_paid":
      return call(withAuth, (client) =>
        ownerMarkBookingPaid({
          client,
          headers,
          path: { booking_id: op.bookingId },
          body: { reference: op.reference },
        }),
      );
    case "cctv_check": {
      // The photo first (a fresh presigned upload each try), then the check with the key.
      let uploadId: string | null = null;
      const upload = await call(withAuth, async (client) => {
        const ticket = await createUpload({
          client,
          body: {
            purpose: "cctv_photo",
            content_type: op.contentType,
            size_bytes: op.size || new File(op.photoUri).size,
            property_id: op.propertyId,
          },
        });
        if (!ticket.data) return ticket;
        const blob = await (await fetch(op.photoUri)).blob();
        const put = await fetch(ticket.data.url, {
          method: "PUT",
          body: blob,
          headers: ticket.data.headers,
        }).catch(() => null);
        if (!put?.ok) return { error: { code: "network_error" } };
        uploadId = ticket.data.upload_id;
        return completeUpload({ client, path: { upload_id: ticket.data.upload_id }, body: {} });
      });
      if (!upload.ok || !uploadId) return upload;
      const id: string = uploadId;
      return call(withAuth, (client) =>
        addCctvCheck({
          client,
          headers,
          path: { property_id: op.propertyId },
          body: { cameras_total: op.total, cameras_working: op.working, upload_id: id },
        }),
      );
    }
  }
}

function forget(item: QueueItem) {
  if (item.op.kind === "cctv_check") {
    try {
      new File(item.op.photoUri).delete();
    } catch {
      /* already gone */
    }
  }
}

export type RunResult =
  { status: "sent" } | { status: "queued" } | { status: "failed"; code: string };

type OfflineValue = {
  items: QueueItem[];
  online: boolean;
  sending: boolean;
  /** Send now if possible; queue it if there's no network. A refusal by the API is returned, not queued. */
  run: (op: QueuedOp, label: string) => Promise<RunResult>;
  /** Keep a photo for a queued CCTV check (copied into the app's own storage). */
  keepPhoto: (uri: string) => string;
  sendNow: () => Promise<void>;
  dismiss: (key: string) => void;
};

const OfflineContext = createContext<OfflineValue | null>(null);

export function OfflineProvider({ children }: { children: ReactNode }) {
  const { user, withAuth, onLogout } = useSession();
  const [items, setItems] = useState<QueueItem[]>([]);
  const [online, setOnline] = useState(true);
  const [sending, setSending] = useState(false);
  const itemsRef = useRef<QueueItem[]>([]);
  const busy = useRef(false);
  const userId = user?.id ?? null;

  const save = useCallback(
    async (next: QueueItem[]) => {
      itemsRef.current = next;
      setItems(next);
      if (userId) await AsyncStorage.setItem(keyFor(userId), JSON.stringify(next));
    },
    [userId],
  );

  // Load this account's queue.
  useEffect(() => {
    let alive = true;
    if (!userId) return; // logged out: the logout hook already cleared the queue
    AsyncStorage.getItem(keyFor(userId)).then((raw) => {
      if (!alive) return;
      const loaded = raw ? (JSON.parse(raw) as QueueItem[]) : [];
      itemsRef.current = loaded;
      setItems(loaded);
    });
    return () => {
      alive = false;
    };
  }, [userId]);

  const sendNow = useCallback(async () => {
    if (busy.current || !userId || !itemsRef.current.some((x) => x.state === "waiting")) return;
    busy.current = true;
    setSending(true);
    try {
      const before = new Map(itemsRef.current.map((x) => [x.key, x]));
      const next = await flush(itemsRef.current, (item) => send(withAuth, item), new Date());
      for (const [key, item] of before) if (!next.some((x) => x.key === key)) forget(item);
      await save(next);
    } finally {
      busy.current = false;
      setSending(false);
    }
  }, [userId, withAuth, save]);

  // Send when the network comes back and when the app returns to the foreground.
  useEffect(() => {
    const offNet = NetInfo.addEventListener((s) => {
      const up = !!s.isConnected && s.isInternetReachable !== false;
      setOnline(up);
      if (up) void sendNow();
    });
    const offApp = AppState.addEventListener("change", (s) => {
      if (s === "active") void sendNow();
    });
    return () => {
      offNet();
      offApp.remove();
    };
  }, [sendNow]);

  // Logout: nothing of this account stays on the phone.
  useEffect(
    () =>
      onLogout(async () => {
        itemsRef.current.forEach(forget);
        if (userId) await AsyncStorage.removeItem(keyFor(userId));
        itemsRef.current = [];
        setItems([]);
      }),
    [onLogout, userId],
  );

  const run = useCallback(
    async (op: QueuedOp, label: string): Promise<RunResult> => {
      const item: QueueItem = {
        key: Crypto.randomUUID(),
        op,
        label,
        queuedAt: new Date().toISOString(),
        state: "waiting",
        attempts: 0,
      };
      // Older queued actions go first, so this one waits behind them.
      if (online && !itemsRef.current.some((x) => x.state === "waiting")) {
        const outcome = await send(withAuth, item);
        if (outcome.ok) {
          forget(item);
          return { status: "sent" };
        }
        if (!outcome.retry) {
          forget(item);
          return { status: "failed", code: outcome.code };
        }
      }
      await save(enqueue(itemsRef.current, item));
      if (online) void sendNow(); // behind older items, or the API was briefly unreachable
      return { status: "queued" };
    },
    [online, withAuth, save, sendNow],
  );

  const keepPhoto = useCallback((uri: string) => {
    const dir = PHOTOS();
    if (!dir.exists) dir.create({ intermediates: true });
    const target = new File(dir, `${Crypto.randomUUID()}.jpg`);
    new File(uri).copy(target);
    return target.uri;
  }, []);

  const dismiss = useCallback(
    (key: string) => {
      const item = itemsRef.current.find((x) => x.key === key);
      if (item) forget(item);
      void save(dismissItem(itemsRef.current, key));
    },
    [save],
  );

  return (
    <OfflineContext.Provider value={{ items, online, sending, run, keepPhoto, sendNow, dismiss }}>
      {children}
    </OfflineContext.Provider>
  );
}

export function useOffline(): OfflineValue {
  const v = useContext(OfflineContext);
  if (!v) throw new Error("useOffline must be used inside <OfflineProvider>");
  return v;
}
