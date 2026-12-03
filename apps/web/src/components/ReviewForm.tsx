"use client";

import { errorMessage, t, type Locale, type MessageKey } from "@nivasgo/i18n";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { writeReviewAction } from "@/app/reviews/actions";
import { FileUpload } from "@/components/owner/FileUpload";

type Aspect = "safety" | "cleanliness" | "food" | "owner_warden" | "value";
const LABEL: Record<Aspect, MessageKey> = {
  safety: "review.safety",
  cleanliness: "review.cleanliness",
  food: "review.food",
  owner_warden: "review.ownerWarden",
  value: "review.value",
};
const CONTACT = /(?:\+?91[\s-]*)?[6-9](?:[\s-]*\d){9}|[\w.+-]+@[\w-]+\.[\w.]+|https?:\/\/|www\./i;

/** Review your stay (docs/design/screens/tenant/Review.dc.html). */
export function ReviewForm({
  locale,
  stayId,
  propertyId,
  foodIncluded,
  movedOut,
  display,
}: {
  locale: Locale;
  stayId: string;
  propertyId: string;
  foodIncluded: boolean;
  movedOut: boolean;
  display: string;
}) {
  const tr = (k: MessageKey, v?: Record<string, string | number>) => t(locale, k, v);
  const router = useRouter();
  const aspects: Aspect[] = [
    "safety",
    "cleanliness",
    ...(foodIncluded ? (["food"] as Aspect[]) : []),
    "owner_warden",
    "value",
  ];
  const [stars, setStars] = useState<Partial<Record<Aspect, number>>>({});
  const [deposit, setDeposit] = useState<"full" | "partial" | "not_yet" | null>(null);
  const [text, setText] = useState("");
  const [photos, setPhotos] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const hasContact = CONTACT.test(text);
  const complete =
    aspects.every((a) => stars[a]) &&
    text.trim().length >= 20 &&
    !hasContact &&
    (!movedOut || deposit);

  return (
    <form
      className="flex flex-col gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (!complete) return;
        start(async () => {
          setError(null);
          const r = await writeReviewAction({
            stay_id: stayId,
            safety: stars.safety!,
            cleanliness: stars.cleanliness!,
            food: foodIncluded ? stars.food! : null,
            owner_warden: stars.owner_warden!,
            value: stars.value!,
            deposit_outcome: movedOut ? deposit : null,
            body: text.trim(),
            photo_ids: photos,
          });
          if (r.ok) router.push("/reviews?sent=1");
          else setError(errorMessage(locale, r.code));
        });
      }}
    >
      {aspects.map((a) => (
        <fieldset key={a} className="flex flex-wrap items-center justify-between gap-2">
          <legend className="sr-only">{tr(LABEL[a])}</legend>
          <span aria-hidden className="font-medium">
            {tr(LABEL[a])}
          </span>
          <span className="flex" role="radiogroup" aria-label={tr(LABEL[a])}>
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                key={n}
                type="button"
                role="radio"
                aria-checked={stars[a] === n}
                aria-label={tr("review.stars", { n })}
                onClick={() => setStars({ ...stars, [a]: n })}
                className={`flex size-11 items-center justify-center ${
                  (stars[a] ?? 0) >= n ? "text-accent" : "text-line-input"
                }`}
              >
                <svg
                  width="26"
                  height="26"
                  viewBox="0 0 24 24"
                  aria-hidden="true"
                  fill="currentColor"
                >
                  <path d="M12 2.8l2.8 5.9 6.4.8-4.7 4.4 1.2 6.4L12 17.2l-5.7 3.1 1.2-6.4-4.7-4.4 6.4-.8z" />
                </svg>
              </button>
            ))}
          </span>
        </fieldset>
      ))}

      {movedOut && (
        <fieldset className="flex flex-col gap-2">
          <legend className="font-medium">{tr("review.depositQuestion")}</legend>
          <div className="flex flex-wrap gap-2">
            {(["full", "partial", "not_yet"] as const).map((d) => (
              <button
                key={d}
                type="button"
                aria-pressed={deposit === d}
                onClick={() => setDeposit(d)}
                className={`min-h-11 rounded-chip border px-4 ${
                  deposit === d ? "border-ink bg-surface-subtle font-semibold" : "border-line-input"
                }`}
              >
                {tr(`review.deposit.${d}`)}
              </button>
            ))}
          </div>
        </fieldset>
      )}

      <label className="flex flex-col gap-1">
        <span className="font-medium">{tr("review.tellOthers")}</span>
        <textarea
          rows={6}
          maxLength={2000}
          value={text}
          onChange={(e) => setText(e.target.value)}
          aria-invalid={hasContact}
          aria-describedby="review-help"
          className="rounded-control border border-line-input p-3"
        />
        <span
          id="review-help"
          className={`text-small ${hasContact ? "text-danger" : "text-ink-muted"}`}
        >
          {hasContact
            ? errorMessage(locale, "review_contains_contact")
            : tr("review.shownAs", { display })}
        </span>
      </label>

      <div className="flex flex-col gap-2">
        <span className="font-medium">{tr("review.photos")}</span>
        {photos.length < 4 && (
          <FileUpload
            key={photos.length}
            purpose="review_photo"
            propertyId={propertyId}
            accept="image/jpeg,image/png,image/webp"
            label={tr("review.addPhoto")}
            locale={locale}
            onUploaded={(_, photoId) => photoId && setPhotos([...photos, photoId])}
          />
        )}
        {photos.length > 0 && (
          <span className="text-small text-ink-muted">
            {tr("review.photosAdded", { n: photos.length })}
          </span>
        )}
      </div>

      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
      <button
        type="submit"
        disabled={!complete || pending}
        className="flex h-12 items-center justify-center rounded-chip bg-ink font-semibold text-surface disabled:opacity-60 hover:bg-ink-hover"
      >
        {tr("review.submit")}
      </button>
      <p className="text-small text-ink-muted">{tr("review.moderated")}</p>
    </form>
  );
}
