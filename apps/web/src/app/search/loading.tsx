import { t } from "@nivasgo/i18n";
import { getLocale } from "@/lib/locale";

/** Skeleton while a page's data loads (layout stays stable; announced to screen readers). */
export default async function Loading() {
  const locale = await getLocale();
  return (
    <div
      role="status"
      aria-busy="true"
      className="mx-auto flex max-w-[1200px] flex-col gap-4 px-4 py-6 sm:px-6"
    >
      <span className="sr-only">{t(locale, "loading")}</span>
      <div className="h-16 w-full animate-pulse rounded-card-sm bg-line" />
      <div className="h-6 w-1/3 animate-pulse rounded bg-line" />
      {[0, 1, 2].map((i) => (
        <div key={i} className="flex gap-4 rounded-card-sm border border-line p-3">
          <div className="h-[140px] w-[190px] animate-pulse rounded-control bg-photo-placeholder" />
          <div className="flex flex-1 flex-col gap-2">
            <div className="h-5 w-2/3 animate-pulse rounded bg-line" />
            <div className="h-4 w-1/2 animate-pulse rounded bg-line" />
            <div className="h-4 w-1/3 animate-pulse rounded bg-line" />
          </div>
        </div>
      ))}
    </div>
  );
}
