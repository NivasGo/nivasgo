"use client";

import { useEffect, useState } from "react";

/** One toast: a sentence and, for a while, an action (Undo). */
export type ToastMessage = {
  text: string;
  action?: { label: string; run: () => void | Promise<void> };
  /** How long it stays (ms). With an action, the action's window: Undo shows for 10 s (Srini, 2026-12-07). */
  ms?: number;
};

type Listener = (m: ToastMessage | null) => void;
const listeners = new Set<Listener>();

/** Show a toast in the owner console (replaces the one showing). Works from any client component. */
export function showToast(m: ToastMessage | null): void {
  for (const l of listeners) l(m);
}

/** How long Undo is offered after an Accept (the server allows a little longer: app/requests.py UNDO_SECONDS). */
export const UNDO_MS = 10_000;

/**
 * The owner console's toast (mounted once by OwnerShell, so it outlives the item that raised it when the page
 * refreshes). Above the phone's bottom bar; announced politely to screen readers.
 */
export function ToastHost() {
  const [msg, setMsg] = useState<ToastMessage | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const l: Listener = (m) => {
      setBusy(false);
      setMsg(m);
    };
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  }, []);
  useEffect(() => {
    if (!msg) return;
    const timer = setTimeout(() => setMsg(null), msg.ms ?? (msg.action ? UNDO_MS : 6_000));
    return () => clearTimeout(timer);
  }, [msg]);
  return (
    <div
      aria-live="polite"
      aria-atomic="true"
      className="pointer-events-none fixed inset-x-0 bottom-22 z-40 flex justify-center px-4 md:bottom-6"
    >
      {msg && (
        <div
          data-testid="owner-toast"
          className="pointer-events-auto flex max-w-[34rem] items-center gap-3 rounded-card bg-ink py-2 ps-4 pe-2 text-surface"
        >
          <span className="min-w-0 flex-1 py-1.5">{msg.text}</span>
          {msg.action && (
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                await msg.action?.run();
              }}
              className="inline-flex h-11 shrink-0 items-center rounded-chip px-4 font-semibold text-surface underline underline-offset-2 hover:bg-ink-hover disabled:opacity-60"
            >
              {msg.action.label}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
