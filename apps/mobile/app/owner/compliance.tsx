import { compliance, type ComplianceStatus } from "@nivasgo/api-client";
import { errorMessage, formatDate, t, type Locale, type MessageKey } from "@nivasgo/i18n";
import * as ImagePicker from "expo-image-picker";
import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { View } from "react-native";
import { useLocale } from "@/locale";
import { useOffline } from "@/offline";
import { useOwner } from "@/owner";
import { Field, Note, QueueBanner, Screen, s } from "@/screen";
import { useSession } from "@/session";
import { Button, StateView, Txt } from "@/ui";

/** "police_registration:missing" → "Police registration · Missing" (same wording as the web console). */
function reasonText(locale: Locale, reason: string): string {
  const [what = "", why = ""] = reason.split(":");
  if (what === "cctv") {
    if (why === "never_checked") return t(locale, "oc.comp.why.neverChecked");
    if (why === "check_overdue") return t(locale, "oc.comp.why.overdue");
    const n = Number(why.split("_")[0]);
    return t(locale, "oc.comp.why.notWorking", { count: Number.isFinite(n) ? n : 0 });
  }
  return `${t(locale, `check.${what}` as MessageKey)} · ${t(locale, `comp.${why}` as MessageKey)}`;
}

/**
 * Compliance for the chosen PG (documents and the Safe Stay badge, with the reason when something is
 * missing) and the weekly CCTV check: a photo of the DVR screen and the camera count. The check works
 * offline: the photo is kept in the app's own storage and uploaded with the check when the network is back.
 * Documents are uploaded from the web console.
 */
export default function Compliance() {
  const { locale, tr } = useLocale();
  const { withAuth } = useSession();
  const { property } = useOwner();
  const { run, keepPhoto } = useOffline();
  const [c, setC] = useState<ComplianceStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [total, setTotal] = useState("");
  const [working, setWorking] = useState("");
  const [photo, setPhoto] = useState<ImagePicker.ImagePickerAsset | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    if (!property) return;
    withAuth((client) => compliance({ client, path: { property_id: property.id } })).then((r) => {
      if (r?.data) {
        setC(r.data);
        setError(null);
      } else setError((r?.error as { code?: string } | undefined)?.code ?? "network_error");
    });
  }, [property, withAuth]);
  useFocusEffect(load);

  const take = async () => {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) return setMsg(tr("app.cameraDenied"));
    const r = await ImagePicker.launchCameraAsync({
      mediaTypes: ["images"],
      quality: 0.6,
      exif: false,
    });
    if (!r.canceled && r.assets[0]) setPhoto(r.assets[0]);
  };

  const submit = async () => {
    const t = Number(total);
    const w = Number(working);
    if (
      !property ||
      !photo ||
      !Number.isInteger(t) ||
      t < 1 ||
      !Number.isInteger(w) ||
      w < 0 ||
      w > t
    )
      return setMsg(errorMessage(locale, "validation_failed"));
    setBusy(true);
    const kept = await keepPhoto(photo.uri).catch(() => null); // encrypted copy, sent now or later
    if (!kept) {
      setBusy(false);
      return setMsg(errorMessage(locale, "generic"));
    }
    const r = await run(
      {
        kind: "cctv_check",
        propertyId: property.id,
        total: t,
        working: w,
        photoUri: kept.uri,
        contentType: photo.mimeType ?? "image/jpeg",
        size: kept.size,
      },
      `${tr("oc.week.cctv_due")} · ${w}/${t}`,
    );
    setBusy(false);
    if (r.status === "failed") return setMsg(errorMessage(locale, r.code));
    setMsg(r.status === "sent" ? tr("app.cctv.saved") : tr("app.queue.queued"));
    setPhoto(null);
    setTotal("");
    setWorking("");
    if (r.status === "sent") load();
  };

  return (
    <Screen title={tr("oc.nav.compliance")} onRefresh={load}>
      <QueueBanner />
      {error && !c && (
        <StateView state="error" message={errorMessage(locale, error)} onRetry={load} />
      )}
      {!c && !error && <StateView state="loading" />}
      {c && (
        <View style={s.card}>
          <Txt weight="semibold">
            {c.badge?.eligible ? tr("oc.comp.badgeOn") : tr("oc.comp.badgeOff")}
          </Txt>
          {(c.badge?.reasons ?? []).map((r) => (
            <Txt key={r} size="small" tone="warn">
              {reasonText(locale, r)}
            </Txt>
          ))}
          {c.documents.map((doc) => (
            <View key={doc.doc_type}>
              <Txt>
                {tr(`check.${doc.doc_type}`)} · {tr(`comp.${doc.status}` as MessageKey)}
                {doc.expires_on ? ` · ${formatDate(new Date(doc.expires_on))}` : ""}
              </Txt>
              {doc.rejection_reason && doc.status === "missing" && (
                <Txt size="small" tone="danger">
                  {tr("oc.comp.rejected", { reason: doc.rejection_reason })}
                </Txt>
              )}
            </View>
          ))}
          <Txt size="small" tone="muted">
            {tr("app.docsOnWeb")}
          </Txt>
        </View>
      )}
      <View style={s.card}>
        <Txt weight="semibold">{tr("oc.week.cctv_due")}</Txt>
        {c?.last_cctv && (
          <Txt size="small" tone="muted">
            {tr("app.cctv.last", {
              date: formatDate(new Date(c.last_cctv.checked_at)),
              working: c.last_cctv.cameras_working,
              total: c.last_cctv.cameras_total,
            })}
          </Txt>
        )}
        <Field
          label={tr("app.cctv.total")}
          value={total}
          onChange={setTotal}
          keyboardType="number-pad"
          maxLength={3}
        />
        <Field
          label={tr("app.cctv.working")}
          value={working}
          onChange={setWorking}
          keyboardType="number-pad"
          maxLength={3}
        />
        <Button
          label={photo ? tr("app.cctv.retake") : tr("app.cctv.photo")}
          onPress={() => void take()}
          kind="secondary"
        />
        {photo && (
          <Txt size="small" tone="primary">
            {tr("app.cctv.photoReady")}
          </Txt>
        )}
        <Button
          label={tr("app.cctv.save")}
          onPress={() => void submit()}
          disabled={busy || !photo}
        />
      </View>
      {msg && <Note>{msg}</Note>}
    </Screen>
  );
}
