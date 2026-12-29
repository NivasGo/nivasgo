import { propertyReviews, replyToReview, type OwnerReview } from "@nivasgo/api-client";
import { errorMessage } from "@nivasgo/i18n";
import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { View } from "react-native";
import { useLocale } from "@/locale";
import { useOwner } from "@/owner";
import { Field, Note, Screen, useScreenStyles } from "@/screen";
import { useSession } from "@/session";
import { Button, StateView, Txt } from "@/ui";

/** Reviews of the chosen PG; the owner replies (never edits or deletes a review). */
export default function OwnerReviews() {
  const s = useScreenStyles();
  const { locale, tr } = useLocale();
  const { withAuth } = useSession();
  const { property } = useOwner();
  const [items, setItems] = useState<OwnerReview[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<string | null>(null);

  const load = useCallback(() => {
    if (!property) return;
    withAuth((client) =>
      propertyReviews({ client, path: { property_id: property.id }, query: { limit: 50 } }),
    ).then((r) => {
      if (r?.data) {
        setItems(r.data.items);
        setError(null);
      } else setError((r?.error as { code?: string } | undefined)?.code ?? "network_error");
    });
  }, [property, withAuth]);
  useFocusEffect(load);

  const reply = async (id: string) => {
    const text = (drafts[id] ?? "").trim();
    if (text.length < 2) return;
    const r = await withAuth((client) =>
      replyToReview({ client, path: { review_id: id }, body: { text } }),
    );
    if (r?.data) {
      setMsg(tr("app.saved"));
      load();
    } else
      setMsg(
        errorMessage(locale, (r?.error as { code?: string } | undefined)?.code ?? "network_error"),
      );
  };

  return (
    <Screen title={tr("oc.nav.reviews")} onRefresh={load}>
      {error && !items && (
        <StateView state="error" message={errorMessage(locale, error)} onRetry={load} />
      )}
      {!items && !error && <StateView state="loading" />}
      {items?.length === 0 && <StateView state="empty" message={tr("app.reviews.none")} />}
      {msg && <Note>{msg}</Note>}
      {items?.map((r) => (
        <View key={r.id} style={s.panel}>
          <Txt weight="semibold">
            {r.author_display} · ★ {r.overall.toFixed(1)}
          </Txt>
          <Txt>{r.body}</Txt>
          {r.owner_reply ? (
            <Txt size="small" tone="secondary">
              {tr("app.reviews.yourReply")}: {r.owner_reply}
            </Txt>
          ) : (
            r.status === "published" && (
              <>
                <Field
                  label={tr("app.reviews.reply")}
                  value={drafts[r.id] ?? ""}
                  onChange={(v) => setDrafts((d) => ({ ...d, [r.id]: v }))}
                  multiline
                  maxLength={1000}
                />
                <Button
                  label={tr("app.reviews.send")}
                  onPress={() => void reply(r.id)}
                  kind="secondary"
                />
              </>
            )
          )}
        </View>
      ))}
    </Screen>
  );
}
