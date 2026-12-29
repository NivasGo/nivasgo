import {
  approveExpenseClaim,
  listExpenseClaims,
  problemCode,
  readFile,
  rejectExpenseClaim,
  type ExpenseClaim,
} from "@nivasgo/api-client";
import { errorMessage, formatPaise, type MessageKey } from "@nivasgo/i18n";
import { useFocusEffect } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { Image, Pressable, View } from "react-native";
import { categoryText, dayText } from "@/book";
import { useLocale } from "@/locale";
import { useOwner } from "@/owner";
import { Field, Note, Screen, useScreenStyles } from "@/screen";
import { useSession } from "@/session";
import { color, tokens, useMetrics } from "@/theme";
import { Button, Chip, StateView, Txt } from "@/ui";

const METHODS = ["cash", "upi", "bank", "card"] as const;
type Method = (typeof METHODS)[number];
const STATUSES = ["submitted", "approved", "rejected", "all"] as const;
type Status = (typeof STATUSES)[number];
const STATUS_LABEL: Record<Status, MessageKey> = {
  submitted: "claims.filter.waiting",
  approved: "claims.status.approved",
  rejected: "claims.status.rejected",
  all: "claims.filter.all",
};
const PAGE = 20;

/**
 * Expense claims (owner; docs/adr/0032 §2), for this property or all of the owner's properties (each row names its
 * property), filtered by status, 20 at a time. Approving asks how the person was paid back and writes the expense to
 * the book (MB- reference); rejecting needs a reason they will see. Needs the network. A claim's receipt photo shows
 * as a thumbnail (daily-ops follow-ups 2026-12-08): its link comes from GET /v1/files/{id} (checked, audit-logged,
 * valid for at most 5 minutes), is asked for again each time the list loads and is never kept on the phone; tapping
 * the thumbnail shows the photo full width.
 */
export default function Claims() {
  const s = useScreenStyles();
  const m = useMetrics();
  const { locale, tr } = useLocale();
  const { withAuth } = useSession();
  const { property, properties } = useOwner();
  const [all, setAll] = useState(false);
  const [status, setStatus] = useState<Status>("submitted");
  const [claims, setClaims] = useState<ExpenseClaim[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<{ id: string; mode: "approve" | "reject" } | null>(null);
  const [method, setMethod] = useState<Method>("cash");
  const [reason, setReason] = useState("");
  const [msg, setMsg] = useState<{ text: string; tone: "info" | "danger" } | null>(null);
  const [busy, setBusy] = useState(false);
  const [photos, setPhotos] = useState<Record<string, string>>({});
  const [big, setBig] = useState<string | null>(null);
  const loadId = useRef(0);

  const fail = (e: unknown) =>
    setMsg({ text: errorMessage(locale, e ? problemCode(e) : "network_error"), tone: "danger" });

  /** Asks for each receipt's short-lived link (one audit row per photo shown). */
  const thumbnails = useCallback(
    (items: ExpenseClaim[], id: number) => {
      for (const c of items) {
        const upload = c.receipt_upload_id;
        if (!upload) continue;
        void withAuth((client) => readFile({ client, path: { upload_id: upload } }))
          .then((r) => {
            const url = r?.data?.url;
            if (url && id === loadId.current) setPhotos((p) => ({ ...p, [c.id]: url }));
          })
          .catch(() => undefined);
      }
    },
    [withAuth],
  );

  const fetchPage = useCallback(
    (after: string | null) =>
      withAuth((client) =>
        listExpenseClaims({
          client,
          query: {
            property_id: all ? undefined : property?.id,
            status,
            limit: PAGE,
            cursor: after ?? undefined,
          },
        }),
      ),
    [all, property, status, withAuth],
  );

  const load = useCallback(() => {
    if (!property) return;
    const id = ++loadId.current;
    setPhotos({});
    setBig(null);
    fetchPage(null).then((r) => {
      if (id !== loadId.current) return;
      if (r?.data) {
        setClaims(r.data.items);
        setCursor(r.data.next_cursor);
        setError(null);
        thumbnails(r.data.items, id);
      } else setError((r?.error as { code?: string } | undefined)?.code ?? "network_error");
    });
  }, [property, fetchPage, thumbnails]);
  useFocusEffect(load);

  const more = async () => {
    if (!cursor) return;
    const id = loadId.current;
    const r = await fetchPage(cursor).catch(() => null);
    if (!r?.data) return fail(r?.error);
    const page = r.data;
    setClaims((c) => [...(c ?? []), ...page.items]);
    setCursor(page.next_cursor);
    thumbnails(page.items, id);
  };

  const approve = async (c: ExpenseClaim) => {
    setBusy(true);
    const r = await withAuth((client) =>
      approveExpenseClaim({ client, path: { claim_id: c.id }, body: { method } }),
    ).catch(() => null);
    setBusy(false);
    if (!r?.data) return fail(r?.error);
    setMsg({ text: tr("claims.approved", { ref: r.data.entry_ref ?? "" }), tone: "info" });
    setOpen(null);
    load();
  };

  const reject = async (c: ExpenseClaim) => {
    if (reason.trim().length < 5)
      return setMsg({ text: tr("claims.rejectReason"), tone: "danger" });
    setBusy(true);
    const r = await withAuth((client) =>
      rejectExpenseClaim({ client, path: { claim_id: c.id }, body: { reason: reason.trim() } }),
    ).catch(() => null);
    setBusy(false);
    if (!r?.data) return fail(r?.error);
    setMsg({ text: tr("claims.rejectedDone"), tone: "info" });
    setOpen(null);
    setReason("");
    load();
  };

  const statusLine = (c: ExpenseClaim) =>
    c.status === "approved"
      ? tr("claims.approvedAs", { ref: c.entry_ref ?? "" })
      : c.status === "rejected"
        ? tr("claims.rejectedWhy", { reason: c.reason ?? "" })
        : tr("claims.status.submitted");

  return (
    <Screen title={tr("claims.title")} onRefresh={load}>
      <Txt size="small" tone="muted">
        {tr("claims.help")}
      </Txt>
      {properties && properties.length > 1 && (
        <View style={s.rowWrap} accessibilityLabel={tr("oc.switchProperty")}>
          <Chip
            label={property?.name ?? ""}
            selected={!all}
            onPress={() => setAll(false)}
            testID="claims-this-property"
          />
          <Chip
            label={tr("book.allProperties")}
            selected={all}
            onPress={() => setAll(true)}
            testID="claims-all-properties"
          />
        </View>
      )}
      <View style={s.rowWrap} accessibilityLabel={tr("claims.filterLabel")}>
        {STATUSES.map((st) => (
          <Chip
            key={st}
            label={tr(STATUS_LABEL[st])}
            selected={st === status}
            onPress={() => setStatus(st)}
            testID={`claims-status-${st}`}
          />
        ))}
      </View>
      {msg && <Note tone={msg.tone}>{msg.text}</Note>}
      {error && !claims && (
        <StateView state="error" message={errorMessage(locale, error)} onRetry={load} />
      )}
      {!claims && !error && <StateView state="loading" />}
      {claims && claims.length === 0 && (
        <StateView
          state="empty"
          message={tr(status === "submitted" ? "claims.none" : "claims.noneHere")}
        />
      )}
      {(claims ?? []).map((c) => (
        <View key={c.id} style={s.panel} testID={`claim-${c.ref}`}>
          <View style={{ flexDirection: "row", gap: m.md }}>
            {c.receipt_upload_id && (
              <Pressable
                accessibilityRole="imagebutton"
                accessibilityLabel={tr(big === c.id ? "claims.hideReceipt" : "claims.viewReceipt")}
                onPress={() => setBig(big === c.id ? null : c.id)}
                disabled={!photos[c.id]}
                testID={`claim-receipt-${c.ref}`}
                style={{
                  width: m.tx(64),
                  height: m.tx(80),
                  borderRadius: tokens.radius.control,
                  backgroundColor: color.surface,
                  borderWidth: 1,
                  borderColor: color.line,
                  overflow: "hidden",
                }}
              >
                {photos[c.id] && (
                  <Image
                    source={{ uri: photos[c.id] }}
                    accessibilityLabel={tr("claims.receiptAlt", { ref: c.ref })}
                    resizeMode="cover"
                    style={{ width: "100%", height: "100%" }}
                  />
                )}
              </Pressable>
            )}
            <View style={{ flex: 1 }}>
              <Txt weight="semibold">
                {[categoryText(locale, c.category_key, c.category_name), c.vendor]
                  .filter(Boolean)
                  .join(" · ")}
              </Txt>
              {all && <Txt size="small">{c.property}</Txt>}
              <Txt size="small" tone="muted">
                {tr("claims.by", { name: c.submitted_by ?? "", date: dayText(locale, c.spent_on) })}{" "}
                · {c.ref}
              </Txt>
              <Txt
                size="small"
                tone={
                  c.status === "submitted" ? "warn" : c.status === "rejected" ? "danger" : "muted"
                }
              >
                {statusLine(c)}
              </Txt>
              {c.note && <Txt size="small">{c.note}</Txt>}
            </View>
            <Txt weight="semibold">{formatPaise(c.amount_paise)}</Txt>
          </View>
          {big === c.id && photos[c.id] && (
            <Image
              source={{ uri: photos[c.id] }}
              accessibilityLabel={tr("claims.receiptAlt", { ref: c.ref })}
              resizeMode="contain"
              style={{ width: "100%", aspectRatio: 3 / 4 }}
            />
          )}
          {c.receipt_upload_id && (
            <Txt size="small" tone="muted">
              {tr("claims.receiptPrivate")}
            </Txt>
          )}
          {c.status !== "submitted" ? null : open?.id === c.id && open.mode === "approve" ? (
            <>
              <Txt size="small" weight="medium" tone="secondary">
                {tr("claims.paidBack")}
              </Txt>
              <View style={s.rowWrap}>
                {METHODS.map((m) => (
                  <Chip
                    key={m}
                    label={tr(`method.${m}`)}
                    selected={m === method}
                    onPress={() => setMethod(m)}
                  />
                ))}
              </View>
              <View style={s.rowWrap}>
                <Button
                  label={tr("claims.approve")}
                  onPress={() => void approve(c)}
                  disabled={busy}
                  style={{ flexGrow: 1 }}
                />
                <Button
                  label={tr("action.cancel")}
                  kind="secondary"
                  onPress={() => setOpen(null)}
                  style={{ flexGrow: 1 }}
                />
              </View>
            </>
          ) : open?.id === c.id && open.mode === "reject" ? (
            <>
              <Field
                label={tr("claims.rejectReason")}
                value={reason}
                onChange={setReason}
                maxLength={300}
              />
              <View style={s.rowWrap}>
                <Button
                  label={tr("claims.reject")}
                  onPress={() => void reject(c)}
                  disabled={busy}
                  style={{ flexGrow: 1 }}
                />
                <Button
                  label={tr("action.cancel")}
                  kind="secondary"
                  onPress={() => setOpen(null)}
                  style={{ flexGrow: 1 }}
                />
              </View>
            </>
          ) : (
            <View style={s.rowWrap}>
              <Button
                label={tr("claims.approve")}
                onPress={() => {
                  setOpen({ id: c.id, mode: "approve" });
                  setMethod("cash");
                }}
                style={{ flexGrow: 1 }}
              />
              <Button
                label={tr("claims.reject")}
                kind="secondary"
                onPress={() => {
                  setOpen({ id: c.id, mode: "reject" });
                  setReason("");
                }}
                style={{ flexGrow: 1 }}
              />
            </View>
          )}
        </View>
      ))}
      {cursor && <Button label={tr("claims.more")} kind="secondary" onPress={() => void more()} />}
    </Screen>
  );
}
