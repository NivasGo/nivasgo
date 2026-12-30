import {
  completeUpload,
  createUpload,
  myComplaint,
  myComplaints,
  raiseComplaint,
  reopenComplaint,
  type Complaint,
  type MyComplaints,
} from "@nivasgo/api-client";
import { errorMessage, formatDayMonth, formatTime } from "@nivasgo/i18n";
import * as ImagePicker from "expo-image-picker";
import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { View } from "react-native";
import { useLocale } from "@/locale";
import { Field, Note, Row, Screen, useScreenStyles } from "@/screen";
import { useMetrics } from "@/theme";
import { useSession } from "@/session";
import { Button, Chip, StateView, Txt } from "@/ui";

const CATEGORIES = [
  "water",
  "electricity",
  "plumbing",
  "furniture",
  "cleaning",
  "food",
  "internet",
  "safety",
  "other",
] as const;
type Category = (typeof CATEGORIES)[number];
const codeOf = (e: unknown) => (e as { code?: string } | undefined)?.code ?? "network_error";

/**
 * Complaints for residents (docs/adr/0032 §4): raise one about the place you live now, with an optional photo
 * (private: only the owner, warden and the person fixing it see it), and follow what happens. Reopen within
 * 7 days of it being resolved.
 */
export default function MyComplaintsScreen() {
  const { locale, tr } = useLocale();
  const s = useScreenStyles();
  const m = useMetrics();
  const { withAuth } = useSession();
  const [data, setData] = useState<MyComplaints | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [category, setCategory] = useState<Category | null>(null);
  const [text, setText] = useState("");
  const [photo, setPhoto] = useState<ImagePicker.ImagePickerAsset | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<Complaint | null>(null);
  const [note, setNote] = useState("");

  const load = useCallback(() => {
    withAuth((client) => myComplaints({ client })).then((r) => {
      if (r?.data) {
        setData(r.data);
        setError(null);
      } else setError(codeOf(r?.error));
    });
  }, [withAuth]);
  useFocusEffect(load);

  const show = async (id: string) => {
    const r = await withAuth((client) => myComplaint({ client, path: { complaint_id: id } }));
    if (r?.data) setOpen(r.data);
  };

  const pickPhoto = async () => {
    const r = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      quality: 0.6,
      exif: false,
    });
    if (!r.canceled && r.assets[0]) setPhoto(r.assets[0]);
  };

  /** Presigned PUT straight to private storage, then the API checks it and strips location data. */
  const uploadPhoto = async (asset: ImagePicker.ImagePickerAsset): Promise<string | null> => {
    const blob = await fetch(asset.uri)
      .then((res) => res.blob())
      .catch(() => null);
    if (!blob) return null;
    const ticket = await withAuth((client) =>
      createUpload({
        client,
        body: {
          purpose: "complaint_photo",
          content_type: asset.mimeType ?? "image/jpeg",
          size_bytes: blob.size,
        },
      }),
    );
    if (!ticket?.data) return null;
    const put = await fetch(ticket.data.url, {
      method: "PUT",
      body: blob,
      headers: ticket.data.headers,
    }).catch(() => null);
    if (!put?.ok) return null;
    const done = await withAuth((client) =>
      completeUpload({ client, path: { upload_id: ticket.data.upload_id }, body: {} }),
    );
    return done?.data ? ticket.data.upload_id : null;
  };

  const send = async () => {
    if (!category || text.trim().length < 5) return setMsg(tr("cp.incomplete"));
    setBusy(true);
    let photoId: string | null = null;
    if (photo) {
      photoId = await uploadPhoto(photo);
      if (!photoId) {
        setBusy(false);
        return setMsg(errorMessage(locale, "generic"));
      }
    }
    const r = await withAuth((client) =>
      raiseComplaint({
        client,
        body: { category, description: text.trim(), photo_upload_id: photoId },
      }),
    );
    setBusy(false);
    if (r?.data) {
      setMsg(tr("cp.sent", { ref: r.data.ref }));
      setCategory(null);
      setText("");
      setPhoto(null);
      setOpen(r.data);
      load();
    } else setMsg(errorMessage(locale, codeOf(r?.error)));
  };

  const reopen = async (c: Complaint) => {
    if (note.trim().length < 5) return setMsg(tr("cp.incomplete"));
    const r = await withAuth((client) =>
      reopenComplaint({ client, path: { complaint_id: c.id }, body: { note: note.trim() } }),
    );
    if (r?.data) {
      setMsg(tr("cp.reopened"));
      setNote("");
      setOpen(r.data);
      load();
    } else setMsg(errorMessage(locale, codeOf(r?.error)));
  };

  return (
    <Screen title={tr("cp.mine")} onRefresh={load}>
      {error && !data && (
        <StateView state="error" message={errorMessage(locale, error)} onRetry={load} />
      )}
      {!data && !error && <StateView state="loading" />}
      {msg && <Note>{msg}</Note>}
      {open && (
        <View style={s.card}>
          <Txt weight="semibold">
            {tr(`cp.cat.${open.category}`)} · {tr(`cp.status.${open.status}`)}
          </Txt>
          <Txt size="small" tone="muted">
            {open.ref} · {tr("cp.raised", { date: formatDayMonth(locale, open.created_at) })}
          </Txt>
          <Txt>{open.description}</Txt>
          <Txt weight="semibold">{tr("cp.timeline")}</Txt>
          {(open.events ?? []).map((e, i) => (
            <View key={i} style={{ gap: m.sp(2) }}>
              <Txt weight="medium">{tr(`cp.status.${e.status}`)}</Txt>
              <Txt size="small" tone="muted">
                {e.by_role === "resident" ? tr("cp.by.resident") : tr(`cp.by.${e.by_role}`)} ·{" "}
                {formatDayMonth(locale, e.at)}, {formatTime(new Date(e.at))}
              </Txt>
              {e.note ? <Txt size="small">{e.note}</Txt> : null}
            </View>
          ))}
          {open.can_reopen && (
            <>
              <Field
                label={tr("cp.reopen")}
                value={note}
                onChange={setNote}
                multiline
                maxLength={500}
                help={tr("cp.reopenHint")}
              />
              <Button
                label={tr("cp.reopenSend")}
                onPress={() => void reopen(open)}
                kind="secondary"
              />
            </>
          )}
        </View>
      )}
      {data && data.items.length > 0 && (
        <View style={s.card}>
          {data.items.map((c) => (
            <Row
              key={c.id}
              label={`${tr(`cp.cat.${c.category}`)} · ${tr(`cp.status.${c.status}`)}`}
              detail={`${c.ref} · ${tr("cp.raised", { date: formatDayMonth(locale, c.created_at) })}`}
              onPress={() => void show(c.id)}
            />
          ))}
        </View>
      )}
      {data && (
        <View style={s.card}>
          <Txt weight="semibold">{tr("cp.new")}</Txt>
          {data.can_raise && data.property_name ? (
            <>
              <Txt size="small" tone="secondary">
                {tr("cp.mineSub", { property: data.property_name })}
              </Txt>
              <Txt size="small" weight="medium" tone="secondary">
                {tr("cp.category")}
              </Txt>
              <View style={s.rowWrap}>
                {CATEGORIES.map((c) => (
                  <Chip
                    key={c}
                    label={tr(`cp.cat.${c}`)}
                    selected={category === c}
                    onPress={() => setCategory(c)}
                  />
                ))}
              </View>
              <Field
                label={tr("cp.description")}
                value={text}
                onChange={setText}
                multiline
                maxLength={1000}
                placeholder={tr("cp.descriptionHint")}
                testID="complaint-text"
              />
              <Button
                label={photo ? tr("cp.photoAdded") : tr("cp.photo")}
                onPress={() => void pickPhoto()}
                kind="secondary"
              />
              <Txt size="small" tone="muted">
                {tr("cp.photoPrivate")}
              </Txt>
              <Button
                label={tr("cp.send")}
                onPress={() => void send()}
                disabled={busy}
                testID="complaint-send"
              />
            </>
          ) : (
            <Txt tone="muted">{tr("cp.noStay")}</Txt>
          )}
        </View>
      )}
    </Screen>
  );
}
