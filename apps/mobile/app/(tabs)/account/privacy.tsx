import {
  exportMyData,
  myDataRequests,
  requestErasure,
  type DataRequest,
} from "@nivasgo/api-client";
import { errorMessage, formatDate } from "@nivasgo/i18n";
import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { useCallback, useEffect, useState } from "react";
import { View } from "react-native";
import { useReauth } from "@/ConfirmItsYou";
import { useLocale } from "@/locale";
import { Field, Note, Screen, useScreenStyles } from "@/screen";
import { useSession } from "@/session";
import { Button, Txt } from "@/ui";

/**
 * Your data (DPDP): download a copy (JSON, shared through the phone's share sheet and then deleted from the
 * app's storage) and ask for your account to be deleted (needs "Confirm it's you").
 */
export default function Privacy() {
  const { locale, tr } = useLocale();
  const s = useScreenStyles();
  const { withAuth } = useSession();
  const reauth = useReauth();
  const [requests, setRequests] = useState<DataRequest[]>([]);
  const [reason, setReason] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    withAuth((client) => myDataRequests({ client })).then((r) => r?.data && setRequests(r.data));
  }, [withAuth]);
  useEffect(load, [load]);

  const download = async () => {
    setBusy(true);
    const r = await withAuth((client) => exportMyData({ client }));
    setBusy(false);
    if (!r?.data)
      return setMsg(
        errorMessage(locale, (r?.error as { code?: string } | undefined)?.code ?? "network_error"),
      );
    const file = new File(Paths.cache, "nivasgo-my-data.json");
    file.write(JSON.stringify(r.data, null, 2));
    try {
      await Sharing.shareAsync(file.uri, {
        mimeType: "application/json",
        dialogTitle: tr("account.download"),
      });
    } finally {
      file.delete(); // nothing stays in the app's storage
    }
    load();
  };

  const erase = async () => {
    setBusy(true);
    const r = await reauth.run((client) =>
      requestErasure({ client, body: { kind: "erasure", reason: reason.trim() || null } }),
    );
    setBusy(false);
    if (r?.data) {
      setConfirming(false);
      setMsg(tr("account.erasePending", { date: formatDate(locale, new Date(r.data.due_by)) }));
      load();
    } else if (r?.error)
      setMsg(errorMessage(locale, (r.error as { code?: string }).code ?? "generic"));
  };

  return (
    <Screen title={tr("account.data")}>
      <Txt size="small" tone="secondary">
        {tr("account.dataExplain")}
      </Txt>
      <Button
        label={tr("account.download")}
        onPress={() => void download()}
        kind="secondary"
        disabled={busy}
      />
      <View style={s.card}>
        <Txt weight="semibold">{tr("account.erase")}</Txt>
        <Txt size="small" tone="secondary">
          {tr("account.eraseExplain")}
        </Txt>
        {confirming ? (
          <>
            <Field
              label={tr("account.eraseReason")}
              value={reason}
              onChange={setReason}
              multiline
              maxLength={500}
            />
            <Button
              label={tr("account.eraseConfirm")}
              onPress={() => void erase()}
              disabled={busy}
            />
            <Button
              label={tr("account.keep")}
              onPress={() => setConfirming(false)}
              kind="secondary"
            />
          </>
        ) : (
          <Button
            label={tr("account.erase")}
            onPress={() => setConfirming(true)}
            kind="secondary"
          />
        )}
      </View>
      {msg && <Note>{msg}</Note>}
      {requests.map((q) => (
        <Txt key={q.id} size="small">
          {tr(`account.req.${q.kind}`)} · {tr(`account.status.${q.status}`)} ·{" "}
          {formatDate(locale, new Date(q.requested_at))}
        </Txt>
      ))}
      {reauth.modal}
    </Screen>
  );
}
