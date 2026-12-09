"use client";

import type { Photo } from "@nivasgo/api-client";
import { errorMessage, t, type Locale, type MessageKey } from "@nivasgo/i18n";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { confirmCropAction } from "@/app/owner/actions";
import { PhotoEditor } from "@/components/owner/PhotoEditor";
import { btn } from "@/components/owner/ui";
import { photoSrcSet } from "@/lib/photo-sizes";

/** "Check crops": photos we cut to 4:3 automatically; the owner says Looks good, or adjusts the crop. */
export function CheckCrops({
  photos,
  propertyId,
  locale,
}: {
  photos: Photo[];
  propertyId: string;
  locale: Locale;
}) {
  const tr = (k: MessageKey, v?: Record<string, string | number>) => t(locale, k, v);
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [adjusting, setAdjusting] = useState<Photo | null>(null);
  const list = photos.filter((p) => p.edit?.has_master);
  const done = list.filter((p) => p.edit?.crop_checked).length;

  const good = (id: string) =>
    start(async () => {
      setError(null);
      const r = await confirmCropAction(id);
      if (!r.ok) return setError(errorMessage(locale, r.code));
      router.refresh();
    });

  return (
    <div className="flex flex-col gap-4">
      <Link
        href="/owner/listing"
        className="inline-flex min-h-11 items-center gap-1 text-small font-medium"
      >
        ‹ {tr("pe.check.back")}
      </Link>
      <p className="text-ink-muted">{tr("pe.check.help", { n: list.length })}</p>
      <p className="font-semibold">{tr("pe.check.progress", { done, n: list.length })}</p>
      {list.length > 0 && done === list.length && (
        <p role="status" className="rounded-card bg-surface-subtle px-3 py-2 text-available">
          {tr("pe.check.empty")}
        </p>
      )}
      {error && (
        <p role="alert" className="rounded-card bg-danger-bg px-3 py-2 text-danger">
          {error}
        </p>
      )}
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {list.map((ph) => {
          const checked = !!ph.edit?.crop_checked;
          return (
            <li
              key={ph.id}
              className={`flex flex-col gap-2 rounded-card border bg-surface p-2 ${checked ? "border-available" : "border-line"}`}
            >
              <div className="relative aspect-[4/3] overflow-hidden rounded-control bg-surface-subtle">
                {ph.url && (
                  // eslint-disable-next-line @next/next/no-img-element -- CDN or short-lived preview
                  <img
                    src={ph.card_url ?? ph.url}
                    srcSet={photoSrcSet({ ...ph, url: ph.url })}
                    sizes="(min-width: 1280px) 20vw, (min-width: 640px) 40vw, 90vw"
                    alt={tr(`photo.label.${ph.label}` as MessageKey)}
                    className="size-full object-cover"
                  />
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {checked ? (
                  <span className="inline-flex min-h-11 items-center rounded-chip bg-surface-subtle px-3 text-small font-medium text-available">
                    ✓ {tr("pe.check.done")}
                  </span>
                ) : (
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => good(ph.id)}
                    className={btn.primary}
                  >
                    {tr("pe.check.good")}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setAdjusting(ph)}
                  className={btn.secondary}
                  aria-haspopup="dialog"
                >
                  {tr("pe.check.adjust")}
                </button>
              </div>
            </li>
          );
        })}
      </ul>
      {adjusting && (
        <PhotoEditor
          locale={locale}
          propertyId={propertyId}
          sources={[{ kind: "existing", photo: adjusting }]}
          coverId={photos[0]?.id}
          onClose={() => setAdjusting(null)}
        />
      )}
    </div>
  );
}
