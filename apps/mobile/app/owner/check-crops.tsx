import { confirmPhotoCrop, problemCode, propertyPhotos, type Photo } from "@nivasgo/api-client";
import { errorMessage } from "@nivasgo/i18n";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { Image, View } from "react-native";
import { useLocale } from "@/locale";
import { useOwner } from "@/owner";
import { cropProgress, showLooksGood } from "@/photo-editor-core";
import { Note, Screen, useScreenStyles } from "@/screen";
import { useSession } from "@/session";
import { color, tokens, useMetrics } from "@/theme";
import { Button, StateView, Txt } from "@/ui";

/**
 * Check crops: photos we cut to 4:3 automatically. The owner taps "Looks good" or opens the editor to move the
 * crop. A photo that is already checked shows "Checked" and "Adjust" only.
 */
export default function CheckCrops() {
  const s = useScreenStyles();
  const m = useMetrics();
  const { locale, tr } = useLocale();
  const { withAuth } = useSession();
  const { property } = useOwner();
  const [photos, setPhotos] = useState<Photo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const load = useCallback(() => {
    if (!property) return;
    withAuth((client) => propertyPhotos({ client, path: { property_id: property.id } })).then(
      (r) => {
        if (r?.data) {
          setPhotos(r.data.filter((p) => p.purpose === "listing_photo"));
          setError(null);
        } else setError(problemCode(r?.error));
      },
    );
  }, [property, withAuth]);
  useFocusEffect(load);

  const good = async (id: string) => {
    setProblem(null);
    const r = await withAuth((client) => confirmPhotoCrop({ client, path: { photo_id: id } }));
    if (!r?.data)
      return setProblem(errorMessage(locale, r ? problemCode(r.error) : "network_error"));
    setPhotos(
      (all) =>
        all &&
        all.map((p) =>
          p.id === id && p.edit ? { ...p, edit: { ...p.edit, crop_checked: true } } : p,
        ),
    );
  };

  const { list, done, all } = cropProgress(photos ?? []);
  return (
    <Screen title={tr("pe.check.title")} onRefresh={load}>
      <Txt size="small" tone="muted">
        {tr("pe.check.help", { n: list.length })}
      </Txt>
      {photos && (
        <Txt weight="bold" size="small">
          {tr("pe.check.progress", { done, n: list.length })}
        </Txt>
      )}
      {all && <Note>{tr("pe.check.empty")}</Note>}
      {problem && <Note tone="danger">{problem}</Note>}
      {error && !photos && (
        <StateView state="error" message={errorMessage(locale, error)} onRetry={load} />
      )}
      {!photos && !error && <StateView state="loading" />}
      {list.map((p) => {
        const checked = !showLooksGood(p);
        return (
          <View
            key={p.id}
            style={[s.card, checked && { borderColor: color.available, borderWidth: 2 }]}
          >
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
            <View style={[s.rowWrap, { alignItems: "center" }]}>
              {checked ? (
                <View
                  style={{
                    minHeight: tokens.touchTarget,
                    paddingHorizontal: m.md,
                    borderRadius: tokens.radius.chip,
                    backgroundColor: color["available-bg"],
                    justifyContent: "center",
                  }}
                >
                  <Txt size="small" weight="semibold" tone="available">
                    ✓ {tr("pe.check.done")}
                  </Txt>
                </View>
              ) : (
                <Button
                  testID={`crop-good-${p.id}`}
                  label={tr("pe.check.good")}
                  onPress={() => void good(p.id)}
                />
              )}
              <Button
                testID={`crop-adjust-${p.id}`}
                kind="secondary"
                label={tr("pe.check.adjust")}
                onPress={() =>
                  router.push({
                    pathname: "/owner/photo-editor",
                    params: {
                      mode: "edit",
                      start: p.id,
                      from: "check-crops",
                      open: String(Date.now()),
                    },
                  })
                }
              />
            </View>
          </View>
        );
      })}
    </Screen>
  );
}
