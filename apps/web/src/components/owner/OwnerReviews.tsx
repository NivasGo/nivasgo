"use client";

import type { OwnerReview } from "@nivasgo/api-client";
import { errorMessage, t, type Locale, type MessageKey } from "@nivasgo/i18n";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { reviewOpAction } from "@/app/owner/reviews/actions";
import { ReviewItem } from "@/components/Reviews";
import { Alert, btn, input } from "@/components/owner/ui";

/** Reviews of this PG with a public reply (owner) and "ask moderators to look again". */
export function OwnerReviews({
  locale,
  reviews,
  isOwner,
}: {
  locale: Locale;
  reviews: OwnerReview[];
  isOwner: boolean;
}) {
  const tr = (k: MessageKey) => t(locale, k);
  if (reviews.length === 0) return <Alert>{tr("oc.rev.empty")}</Alert>;
  return (
    <ul className="flex flex-col gap-4">
      {reviews.map((r) => (
        <li
          key={r.id}
          className="flex flex-col gap-3 rounded-card border border-line bg-surface p-4 sm:p-5"
        >
          <ReviewItem locale={locale} r={r} />
          {r.deposit_outcome && (
            <p className="text-small text-ink-muted">
              {tr("review.depositQuestion")} {tr(`review.deposit.${r.deposit_outcome}`)}
            </p>
          )}
          {r.flagged_reason && (
            <Alert tone="warn">{`${tr("oc.rev.flagged")} ${r.flagged_reason}`}</Alert>
          )}
          {isOwner && <ReviewActions locale={locale} r={r} />}
        </li>
      ))}
    </ul>
  );
}

function ReviewActions({ locale, r }: { locale: Locale; r: OwnerReview }) {
  const tr = (k: MessageKey) => t(locale, k);
  const router = useRouter();
  const [mode, setMode] = useState<"reply" | "flag" | null>(null);
  const [text, setText] = useState(r.owner_reply ?? "");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const submit = () =>
    start(async () => {
      const res = await reviewOpAction(
        mode === "reply" ? { op: "reply", id: r.id, text } : { op: "flag", id: r.id, reason: text },
      );
      if (res.ok) {
        setMsg({ ok: true, text: tr(mode === "reply" ? "oc.rev.replied" : "oc.rev.flagSent") });
        setMode(null);
        router.refresh();
      } else setMsg({ ok: false, text: errorMessage(locale, res.code) });
    });
  return (
    <div className="flex flex-col gap-2">
      {msg && <Alert tone={msg.ok ? "ok" : "error"}>{msg.text}</Alert>}
      {mode ? (
        <form
          className="flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <label className="flex flex-col gap-1">
            <span className="font-medium">
              {tr(mode === "reply" ? "oc.rev.yourReply" : "oc.rev.flagReason")}
            </span>
            <textarea
              rows={3}
              maxLength={mode === "reply" ? 1000 : 300}
              value={text}
              onChange={(e) => setText(e.target.value)}
              className={`${input} h-auto py-2`}
            />
          </label>
          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              disabled={pending || text.trim().length < (mode === "reply" ? 2 : 10)}
              className={btn.primary}
            >
              {tr(mode === "reply" ? "oc.rev.postReply" : "oc.rev.sendFlag")}
            </button>
            <button type="button" className={btn.secondary} onClick={() => setMode(null)}>
              {tr("action.cancel")}
            </button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap gap-2">
          {r.status === "published" && (
            <button
              type="button"
              className={btn.secondary}
              onClick={() => {
                setText(r.owner_reply ?? "");
                setMode("reply");
              }}
            >
              {tr(r.owner_reply ? "oc.rev.editReply" : "oc.rev.reply")}
            </button>
          )}
          {!r.flagged_reason && (
            <button
              type="button"
              className={btn.secondary}
              onClick={() => {
                setText("");
                setMode("flag");
              }}
            >
              {tr("oc.rev.flag")}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
