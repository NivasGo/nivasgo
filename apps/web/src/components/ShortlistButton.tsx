"use client";

import { errorMessage, t, type Locale } from "@nivasgo/i18n";
import { useState, useSyncExternalStore, useTransition } from "react";
import { setShortlisted } from "@/app/shortlist/actions";
import {
  deviceShortlistSnapshot,
  setDeviceShortlisted,
  subscribeDeviceShortlist,
} from "@/lib/device-shortlist";

/**
 * Heart toggle. Optimistic; rolls back and explains on failure. Visitors who are not logged in keep
 * their shortlist on this device; it joins their account when they log in (no login asked here).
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
  const onDevice = useSyncExternalStore(
    subscribeDeviceShortlist,
    deviceShortlistSnapshot,
    () => "",
  ).includes(propertyId);
  const [choice, setSaved] = useState<boolean | null>(null);
  const saved = choice ?? (initial || onDevice);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const toggle = () =>
    start(async () => {
      const next = !saved;
      setSaved(next);
      setError(null);
      // Saved on the device first, so leaving the page at once loses nothing; once the account
      // has it (logged in), the device copy is dropped.
      setDeviceShortlisted(propertyId, next);
      const r = await setShortlisted(propertyId, next);
      if (r.ok) {
        setDeviceShortlisted(propertyId, false);
        return;
      }
      if (r.code === "unauthenticated") return; // visitors: kept on this device
      setDeviceShortlisted(propertyId, !next);
      setSaved(!next);
      setError(errorMessage(locale, r.code));
    });

  const label = t(locale, saved ? "shortlist.removeNamed" : "shortlist.addNamed", { name });
  const heart = (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill={saved ? "currentColor" : "none"}
      stroke="currentColor"
      className={saved ? "text-danger" : undefined}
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
          className="flex size-11 items-center justify-center rounded-full bg-surface/90 text-ink"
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
          className="flex h-11 items-center gap-1.5 rounded-control border border-line-input bg-surface px-3 md:h-9"
        >
          {heart}
          {t(locale, saved ? "shortlist.saved" : "shortlist.add")}
        </button>
      )}
      {error && (
        <span
          role="alert"
          className="absolute right-0 top-full z-10 mt-1 w-56 rounded-control bg-surface p-2 text-small text-danger shadow-float"
        >
          {error}
        </span>
      )}
    </span>
  );
}
