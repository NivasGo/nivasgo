import {
  deleteMyReview,
  myReviews,
  reviewableStays,
  writeReview,
  type MyReview,
  type ReviewableStay,
} from "@nivasgo/api-client";
import { errorMessage, formatDayMonth } from "@nivasgo/i18n";
import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { View } from "react-native";
import { useLocale } from "@/locale";
import { Field, Note, Screen, useScreenStyles } from "@/screen";
import { useMetrics } from "@/theme";
import { useSession } from "@/session";
import { Button, Chip, StateView, Txt } from "@/ui";

type Scores = {
  safety: number;
  cleanliness: number;
  food: number;
  owner_warden: number;
  value: number;
};
const ASPECTS = [
  ["safety", "review.safety"],
  ["cleanliness", "review.cleanliness"],
  ["food", "review.food"],
  ["owner_warden", "review.ownerWarden"],
  ["value", "review.value"],
] as const;

/** Review a verified stay (30+ days, or moved out within 12 months) and see the reviews you wrote. */
export default function MyReviews() {
  const { locale, tr } = useLocale();
  const s = useScreenStyles();
  const m = useMetrics();
  const { withAuth } = useSession();
  const [stays, setStays] = useState<ReviewableStay[] | null>(null);
  const [mine, setMine] = useState<MyReview[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<ReviewableStay | null>(null);
  const [scores, setScores] = useState<Scores>({
    safety: 0,
    cleanliness: 0,
    food: 0,
    owner_warden: 0,
    value: 0,
  });
  const [deposit, setDeposit] = useState<"full" | "partial" | "not_yet" | null>(null);
  const [body, setBody] = useState("");
  const [msg, setMsg] = useState<string | null>(null);

  const load = useCallback(() => {
    Promise.all([
      withAuth((client) => reviewableStays({ client })),
      withAuth((client) => myReviews({ client })),
    ]).then(([a, b]) => {
      if (a?.data && b?.data) {
        setStays(a.data);
        setMine(b.data);
        setError(null);
      } else setError((a?.error as { code?: string } | undefined)?.code ?? "network_error");
    });
  }, [withAuth]);
  useFocusEffect(load);

  const submit = async () => {
    if (!open) return;
    const needed = ASPECTS.filter(([k]) => k !== "food" || open.food_included);
    if (needed.some(([k]) => !scores[k]) || body.trim().length < 20)
      return setMsg(tr("app.reviews.incomplete"));
    const r = await withAuth((client) =>
      writeReview({
        client,
        body: {
          stay_id: open.stay_id,
          safety: scores.safety,
          cleanliness: scores.cleanliness,
          food: open.food_included ? scores.food : null,
          owner_warden: scores.owner_warden,
          value: scores.value,
          deposit_outcome: deposit,
          body: body.trim(),
        },
      }),
    );
    if (r?.data) {
      setOpen(null);
      setBody("");
      setMsg(tr("review.sent"));
      load();
    } else
      setMsg(
        errorMessage(locale, (r?.error as { code?: string } | undefined)?.code ?? "network_error"),
      );
  };

  const withdraw = async (id: string) => {
    const r = await withAuth((client) => deleteMyReview({ client, path: { review_id: id } }));
    if (r && !r.error) load();
  };

  return (
    <Screen title={tr("review.mine")} onRefresh={load}>
      {error && !stays && (
        <StateView state="error" message={errorMessage(locale, error)} onRetry={load} />
      )}
      {!stays && !error && <StateView state="loading" />}
      {msg && <Note>{msg}</Note>}
      {stays && (
        <View style={s.card}>
          <Txt weight="semibold">{tr("review.toWrite")}</Txt>
          {stays.length === 0 && <Txt tone="muted">{tr("review.noStays")}</Txt>}
          {stays.map((st) => (
            <View key={st.stay_id} style={{ gap: m.sm }}>
              <Txt>{st.property}</Txt>
              <Txt size="small" tone="muted">
                {tr("review.youStayed", {
                  from: formatDayMonth(locale, st.stayed_from),
                  to: st.stayed_until ? formatDayMonth(locale, st.stayed_until) : tr("review.now"),
                })}
              </Txt>
              {open?.stay_id === st.stay_id ? (
                <>
                  {ASPECTS.filter(([k]) => k !== "food" || st.food_included).map(([k, label]) => (
                    <View key={k} style={{ gap: m.xs }}>
                      <Txt size="small" weight="medium">
                        {tr(label)}
                      </Txt>
                      <View style={s.rowWrap}>
                        {[1, 2, 3, 4, 5].map((n) => (
                          <Chip
                            key={n}
                            label={`${n}★`}
                            selected={scores[k] === n}
                            onPress={() => setScores((x) => ({ ...x, [k]: n }))}
                          />
                        ))}
                      </View>
                    </View>
                  ))}
                  <Txt size="small" weight="medium">
                    {tr("review.depositQuestion")}
                  </Txt>
                  <View style={s.rowWrap}>
                    {(["full", "partial", "not_yet"] as const).map((d) => (
                      <Chip
                        key={d}
                        label={tr(`review.deposit.${d}`)}
                        selected={deposit === d}
                        onPress={() => setDeposit(d)}
                      />
                    ))}
                  </View>
                  <Field
                    label={tr("review.tellOthers")}
                    value={body}
                    onChange={setBody}
                    multiline
                    maxLength={2000}
                    help={tr("review.shownAs", { display: st.author_display })}
                  />
                  <Txt size="small" tone="muted">
                    {tr("review.moderated")}
                  </Txt>
                  <Button label={tr("review.submit")} onPress={() => void submit()} />
                </>
              ) : (
                <Button label={tr("review.write")} onPress={() => setOpen(st)} kind="secondary" />
              )}
            </View>
          ))}
        </View>
      )}
      {mine && (
        <View style={s.card}>
          <Txt weight="semibold">{tr("review.written")}</Txt>
          {mine.length === 0 && <Txt tone="muted">{tr("review.noneWritten")}</Txt>}
          {mine.map((r) => (
            <View key={r.id} style={{ gap: m.xs }}>
              <Txt>
                {r.property} · {tr(`review.status.${r.status}`)}
              </Txt>
              {r.status !== "removed" && (
                <Button
                  label={tr("review.withdraw")}
                  onPress={() => void withdraw(r.id)}
                  kind="secondary"
                />
              )}
            </View>
          ))}
        </View>
      )}
    </Screen>
  );
}
