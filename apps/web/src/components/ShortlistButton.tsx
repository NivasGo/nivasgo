"use client";

import { errorMessage, t, type Locale } from "@nivasgo/i18n";
import { usePathname, useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { setShortlisted } from "@/app/shortlist/actions";

/**
 * Heart toggle. Optimistic; rolls back and explains on failure. Logged-out visitors are sent to
 * login and come back to the same page.
 */
export function ShortlistButton({
  propertyId,
  name,
  initial,
  locale,
  variant = "icon",
}: {
  propertyId: string;
  name: string;
  initial: boolean;
  locale: Locale;
  variant?: "icon" | "button";
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [saved, setSaved] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const toggle = () =>
    start(async () => {
      const next = !saved;
      setSaved(next);
      setError(null);
      const r = await setShortlisted(propertyId, next);
      if (r.ok) return;
      setSaved(!next);
      if (r.code === "unauthenticated") {
        router.push(`/login?next=${encodeURIComponent(pathname)}`);
        return;
      }
      setError(errorMessage(locale, r.code));
    });

  const label = t(locale, saved ? "shortlist.removeNamed" : "shortlist.addNamed", { name });
  const heart = (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill={saved ? "#B42318" : "none"}
      stroke={saved ? "#B42318" : "currentColor"}
      strokeWidth="2"
    >
      <path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z" />
    </svg>
  );

  return (
    <span className="relative">
      {variant === "icon" ? (
        <button
          type="button"
          onClick={toggle}
          disabled={pending}
          aria-pressed={saved}
          aria-label={label}
          title={label}
          className="flex size-11 items-center justify-center rounded-full bg-ground/90 text-ink-900 shadow-sm"
        >
          {heart}
        </button>
      ) : (
        <button
          type="button"
          onClick={toggle}
          disabled={pending}
          aria-pressed={saved}
          aria-label={label}
          className="flex h-11 items-center gap-1.5 rounded-control border border-line-input bg-ground px-3 md:h-9"
        >
          {heart}
          {t(locale, saved ? "shortlist.saved" : "shortlist.add")}
        </button>
      )}
      {error && (
        <span
          role="alert"
          className="absolute right-0 top-full z-10 mt-1 w-56 rounded-control bg-ground p-2 text-caption text-danger shadow"
        >
          {error}
        </span>
      )}
    </span>
  );
}
