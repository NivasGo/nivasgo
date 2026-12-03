"use client";

/**
 * Print and Download PDF for the legal documents. Both open the browser's print window (the page has print
 * styles: no site header, footer or contents list); "Download PDF" says to choose "Save as PDF" there.
 * No PDF library is bundled for this.
 */
export function PrintButtons({ labels }: { labels: { print: string; pdf: string; hint: string } }) {
  const button =
    "flex h-11 items-center rounded-chip border border-line-input bg-surface px-4 font-semibold text-ink hover:bg-surface-subtle";
  return (
    <div className="flex flex-wrap items-center gap-2 print:hidden">
      <button type="button" className={button} onClick={() => window.print()}>
        {labels.print}
      </button>
      <button
        type="button"
        className={button}
        aria-describedby="pdf-hint"
        onClick={() => window.print()}
      >
        {labels.pdf}
      </button>
      <span id="pdf-hint" className="text-small text-ink-muted">
        {labels.hint}
      </span>
    </div>
  );
}
