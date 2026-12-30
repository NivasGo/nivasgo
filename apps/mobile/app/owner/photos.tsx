import { propertyPhotos, type Photo } from "@nivasgo/api-client";
import { errorMessage } from "@nivasgo/i18n";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { Image, View } from "react-native";
import { useLocale } from "@/locale";
import { useOwner } from "@/owner";
import { hasUncheckedCrops } from "@/photo-editor-core";
import { pickPhotos, setPhotoDraft } from "@/photo-pick";
import { Note, Screen, useScreenStyles } from "@/screen";
import { useSession } from "@/session";
import { color, tokens } from "@/theme";
import { Button, StateView, Txt } from "@/ui";

const MAX_PHOTOS = 20;

/** What a photo's card says about its review: waiting, approved, or rejected with the reason. */
export function photoStatus(photo: Photo, tr: ReturnType<typeof useLocale>["tr"]): string {
  if (photo.status === "rejected")
    return tr("photo.rejected", { reason: photo.rejection_reason ?? "" });
  return photo.status === "approved" ? tr("photo.approved") : tr("photo.pending");
}

/**
 * Photos (owner mode, docs/design/proposals/2026-12-09-photo-editor): the listing's photos with "Add photos",
 * the "Check crops" entry while some automatic crops are unchecked, and an Edit button on each photo.
 */
export default function OwnerPhotos() {
  const s = useScreenStyles();
  const { locale, tr } = useLocale();
  const { withAuth } = useSession();
  const { property } = useOwner();
  const [photos, setPhotos] = useState<Photo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [preparing, setPreparing] = useState(false);

  const load = useCallback(() => {
    if (!property) return;
    withAuth((client) => propertyPhotos({ client, path: { property_id: property.id } })).then(
      (r) => {
        if (r?.data) {
          setPhotos(r.data.filter((p) => p.purpose === "listing_photo"));
          setError(null);
        } else setError((r?.error as { code?: string } | undefined)?.code ?? "network_error");
      },
    );
  }, [property, withAuth]);
  useFocusEffect(load);

  const add = async () => {
    setPreparing(true);
    const picked = await pickPhotos(MAX_PHOTOS - (photos?.length ?? 0)).catch(() => []);
    setPreparing(false);
    if (picked.length === 0) return;
    setPhotoDraft(picked);
    router.push({
      pathname: "/owner/photo-editor",
      params: { mode: "new", open: String(Date.now()) },
    });
  };

  return (
    <Screen title={tr("pe.app.photos")} onRefresh={load}>
      <Txt size="small" tone="muted">
        {tr("pe.app.photosHelp")}
      </Txt>
      {property && (
        <Txt size="small" tone="muted">
          {property.name}
        </Txt>
      )}
      <Button
        testID="photos-add"
        kind="brand"
        label={preparing ? tr("pe.app.preparing") : tr("pe.add")}
        disabled={preparing || (photos?.length ?? 0) >= MAX_PHOTOS}
        onPress={() => void add()}
      />
      {/* Always give the reason: why "Add photos" is greyed out. */}
      {(photos?.length ?? 0) >= MAX_PHOTOS && (
        <Txt size="small" tone="muted">
          {tr("pe.app.full", { max: MAX_PHOTOS })}
        </Txt>
      )}
      {photos && hasUncheckedCrops(photos) && (
        <View style={s.panel}>
          <Txt weight="semibold">{tr("pe.fit.title")}</Txt>
          <Txt size="small" tone="muted">
            {tr("pe.fit.why")}
          </Txt>
          <Button
            testID="photos-check-crops"
            kind="secondary"
            label={tr("pe.fit.cta")}
            onPress={() => router.push("/owner/check-crops")}
          />
        </View>
      )}
      {error && !photos && (
        <StateView state="error" message={errorMessage(locale, error)} onRetry={load} />
      )}
      {!photos && !error && <StateView state="loading" />}
      {photos && photos.length === 0 && <Note>{tr("pe.app.empty")}</Note>}
      {(photos ?? []).map((p) => (
        <View key={p.id} style={s.card}>
          <View
            style={{
              aspectRatio: 4 / 3,
              borderRadius: tokens.radius.control,
              overflow: "hidden",
              backgroundColor: color["surface-subtle"],
            }}
          >
            {p.url ? (
              <Image
                source={{ uri: p.card_url ?? p.url }}
                style={{ flex: 1 }}
                resizeMode="cover"
                accessibilityLabel={tr(`photo.label.${p.label}`)}
              />
            ) : null}
          </View>
          <Txt size="small" weight="semibold">
            {tr(`photo.label.${p.label}`)} · {photoStatus(p, tr)}
          </Txt>
          {p.edit?.pending && (
            <Txt size="small" tone="warn">
              {tr("pe.waiting")}
            </Txt>
          )}
          {!p.edit?.pending && p.edit?.rejection_reason && (
            <Txt size="small" tone="danger">
              {tr("pe.reEditRejected", { reason: p.edit.rejection_reason })}
            </Txt>
          )}
          <Button
            testID={`photo-edit-${p.id}`}
            kind="secondary"
            label={tr("pe.edit")}
            onPress={() =>
              router.push({
                pathname: "/owner/photo-editor",
                params: { mode: "edit", start: p.id, open: String(Date.now()) },
              })
            }
          />
        </View>
      ))}
    </Screen>
  );
}
