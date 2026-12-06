import NetInfo from "@react-native-community/netinfo";
import {
  addBookEntry,
  addCctvCheck,
  completeUpload,
  confirmVacancy,
  createUpload,
  giveNotice,
  ownerMarkBookingPaid,
  problemCode,
  recordPayment,
  setPoliceVerification,
  submitExpenseClaim,
  type Client,
} from "@nivasgo/api-client";
import * as Crypto from "expo-crypto";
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
import { deleteAllPhotos, deleteFile, openPhoto, queue, sealPhoto } from "@/vault";

/**
 * The owner's offline queue (docs/adr/0024; rules in src/queue-core.ts). `run()` sends an action now when
 * it can; with no network it is queued on the phone (encrypted, per account: src/vault.ts) and sent when
 * the network is back, when the app comes to the foreground, or on "Send now". Every action carries an
 * Idempotency-Key, so a repeat is done once by the API. Any end of the session (logout after a warning, a
 * refused refresh, the owner/warden role removed) discards the queue and its photos.
 */

type Result = { data?: unknown; error?: unknown; response?: Response };

async function call(
  withAuth: <T>(fn: (c: Client) => Promise<T & { error?: unknown }>) => Promise<T | null>,
  fn: (c: Client) => Promise<Result>,
): Promise<Outcome> {
  const r = await withAuth(fn).catch(() => ({ error: { code: "network_error" } }) as Result);
  if (!r) return { ok: false, code: "unauthenticated", retry: true }; // logged out meanwhile: keep it
  if (r.data !== undefined && !r.error) return { ok: true };
  const counts = (r.error as { counts?: Record<string, number> } | undefined)?.counts ?? undefined;
  const outcome = classify(r.response?.status, problemCode(r.error));
  return counts && !outcome.ok ? { ...outcome, counts } : outcome;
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
      const upload = await uploadPhoto(withAuth, "cctv_photo", op.propertyId, {
        uri: op.photoUri,
        contentType: op.contentType,
        size: op.size,
      });
      if (!upload.ok) return upload;
      return call(withAuth, (client) =>
        addCctvCheck({
          client,
          headers,
          path: { property_id: op.propertyId },
          body: {
            cameras_total: op.total,
            cameras_working: op.working,
            upload_id: upload.uploadId,
          },
        }),
      );
    }
    case "add_book_entry": {
      let receipt: string | null = null;
      if (op.photo) {
        const upload = await uploadPhoto(withAuth, "receipt_photo", op.propertyId, op.photo);
        if (!upload.ok) return upload;
        receipt = upload.uploadId;
      }
      return call(withAuth, (client) =>
        addBookEntry({
          client,
          headers,
          body: {
            property_id: op.propertyId,
            direction: op.direction,
            amount_paise: op.amountPaise,
            method: op.method,
            category_id: op.categoryId,
            entry_date: op.entryDate,
            vendor: op.vendor,
            note: op.note,
            receipt_upload_id: receipt,
            confirm_negative_cash: op.confirmNegativeCash ?? false,
          },
        }),
      );
    }
    case "submit_expense_claim": {
      let receipt: string | null = null;
      if (op.photo) {
        const upload = await uploadPhoto(withAuth, "claim_photo", op.propertyId, op.photo);
        if (!upload.ok) return upload;
        receipt = upload.uploadId;
      }
      return call(withAuth, (client) =>
        submitExpenseClaim({
          client,
          headers,
          body: {
            property_id: op.propertyId,
            amount_paise: op.amountPaise,
            category_id: op.categoryId,
            spent_on: op.spentOn,
            vendor: op.vendor,
            note: op.note,
            receipt_upload_id: receipt,
          },
        }),
      );
    }
  }
}

/** Uploads a kept (encrypted) photo through a fresh presigned PUT; the upload id on success. */
async function uploadPhoto(
  withAuth: Parameters<typeof call>[0],
  purpose: "cctv_photo" | "receipt_photo" | "claim_photo",
  propertyId: string,
  photo: { uri: string; contentType: string; size: number },
): Promise<{ ok: true; uploadId: string } | Exclude<Outcome, { ok: true }>> {
  let uploadId: string | null = null;
  const r = await call(withAuth, async (client) => {
    const ticket = await createUpload({
      client,
      body: {
        purpose,
        content_type: photo.contentType,
        size_bytes: photo.size,
        property_id: propertyId,
      },
    });
    if (!ticket.data) return ticket;
    // The kept photo is encrypted: a plain copy exists only for this upload.
    const temp = await openPhoto(photo.uri);
    const put = await fetch(temp.uri)
      .then((res) => res.blob())
      .then((blob) =>
        fetch(ticket.data.url, { method: "PUT", body: blob, headers: ticket.data.headers }),
      )
      .catch(() => null)
      .finally(() => deleteFile(temp.uri));
    if (!put?.ok) return { error: { code: "network_error" } };
    uploadId = ticket.data.upload_id;
    return completeUpload({ client, path: { upload_id: ticket.data.upload_id }, body: {} });
  });
  if (!r.ok) return r;
  if (!uploadId) return { ok: false, code: "network_error", retry: true };
  return { ok: true, uploadId };
}

function forget(item: QueueItem) {
  if (item.op.kind === "cctv_check") deleteFile(item.op.photoUri);
  if (
    (item.op.kind === "add_book_entry" || item.op.kind === "submit_expense_claim") &&
    item.op.photo
  ) {
    deleteFile(item.op.photo.uri);
  }
}

export type RunResult =
  | { status: "sent" }
  | { status: "queued" }
  | { status: "failed"; code: string; counts?: Record<string, number> };

type OfflineValue = {
  items: QueueItem[];
  online: boolean;
  sending: boolean;
  /** Send now if possible; queue it if there's no network. A refusal by the API is returned, not queued. */
  run: (op: QueuedOp, label: string) => Promise<RunResult>;
  /** Keep a photo for a queued CCTV check (an encrypted copy in the app's own storage). */
  keepPhoto: (uri: string) => Promise<{ uri: string; size: number }>;
  sendNow: () => Promise<void>;
  dismiss: (key: string) => void;
};

const OfflineContext = createContext<OfflineValue | null>(null);

export function OfflineProvider({ children }: { children: ReactNode }) {
  const { user, withAuth, onSessionEnd } = useSession();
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
      if (userId) await queue.save(userId, next);
    },
    [userId],
  );

  // Load this account's queue.
  useEffect(() => {
    let alive = true;
    if (!userId) return; // logged out: the logout hook already cleared the queue
    void queue.load(userId).then((loaded) => {
      if (!alive) return;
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

  // Any end of the session (logout, refused refresh, role removed): nothing of it stays on the phone.
  useEffect(
    () =>
      onSessionEnd(async () => {
        itemsRef.current.forEach(forget);
        deleteAllPhotos();
        if (userId) await queue.clear(userId);
        itemsRef.current = [];
        setItems([]);
      }),
    [onSessionEnd, userId],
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
          return { status: "failed", code: outcome.code, counts: outcome.counts };
        }
      }
      await save(enqueue(itemsRef.current, item));
      if (online) void sendNow(); // behind older items, or the API was briefly unreachable
      return { status: "queued" };
    },
    [online, withAuth, save, sendNow],
  );

  const keepPhoto = useCallback(
    (uri: string) => (userId ? sealPhoto(uri, userId) : Promise.reject(new Error("logged out"))),
    [userId],
  );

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
