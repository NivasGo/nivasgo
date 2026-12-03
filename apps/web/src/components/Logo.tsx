/** NivasGo mark from docs/design/screens/web/Home.dc.html. */
export function Logo() {
  return (
    <span className="flex items-center gap-2 text-ink">
      <svg width="26" height="26" viewBox="0 0 28 28" aria-hidden="true">
        <rect width="28" height="28" rx="7" className="fill-ink" />
        <path
          d="M7 14.5 14 8l7 6.5V21H7z"
          fill="none"
          className="stroke-surface"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        <path
          d="M11.5 16.5l2 2 3.5-3.5"
          fill="none"
          className="stroke-accent"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      <span className="type-h3">NivasGo</span>
    </span>
  );
}
