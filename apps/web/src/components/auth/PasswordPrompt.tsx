"use client";

import { t, type Locale } from "@nivasgo/i18n";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { dismissPasswordPromptAction } from "@/app/login/actions";

/**
 * "Set a password to log in faster": shown to a signed-in account with no password (so it logged in with
 * a code). "Set password" opens the Account password form (the owner console's own one there); "Not now" hides it for 7 days (server-side, so
 * every device agrees). Codes cost an SMS each; a password login sends none.
 */
export function PasswordPrompt({
  locale,
  className = "",
  href = "/account#password",
  variant = "card",
}: {
  locale: Locale;
  className?: string;
  /** Where "Set password" goes: the owner console passes its own Account page. */
  href?: string;
  /** "bar": one slim line (the owner console shows it on Today only). */
  variant?: "card" | "bar";
}) {
  const router = useRouter();
  const [hidden, setHidden] = useState(false);
  const [pending, start] = useTransition();
  if (hidden) return null;
  const notNow = () =>
    start(async () => {
      setHidden(true);
      await dismissPasswordPromptAction();
      router.refresh();
    });
  if (variant === "bar")
    return (
      <aside
        aria-label={t(locale, "prompt.password.title")}
        className={`flex min-h-11 items-center gap-2 rounded-card border border-line bg-surface-subtle pl-3 ${className}`}
      >
        <Link
          href={href}
          className="flex min-h-11 min-w-0 flex-1 items-center py-2 font-semibold text-ink underline-offset-2"
        >
          {/* Wraps to a second line when it doesn't fit (Telugu at 360px); never an ellipsis. */}
          <span className="min-w-0 break-words">{t(locale, "prompt.password.bar")}</span>
        </Link>
        <button
          type="button"
          className="h-11 shrink-0 px-3 text-small text-ink-muted underline disabled:opacity-60"
          disabled={pending}
          onClick={notNow}
        >
          {t(locale, "prompt.password.notNow")}
        </button>
      </aside>
    );
  return (
    <aside
      aria-labelledby="password-prompt-title"
      className={`flex flex-col gap-3 rounded-card border border-line bg-surface-subtle p-4 md:flex-row md:items-center md:gap-5 ${className}`}
    >
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <h2 id="password-prompt-title" className="font-body text-lead font-semibold">
          {t(locale, "prompt.password.title")}
        </h2>
        <p className="text-small text-ink-muted">{t(locale, "prompt.password.text")}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Link
          href={href}
          className="flex h-11 items-center rounded-chip bg-ink px-5 font-semibold text-surface no-underline hover:bg-ink-hover hover:text-surface"
        >
          {t(locale, "password.set")}
        </Link>
        <button
          type="button"
          className="h-11 rounded-chip border border-line-input bg-surface px-5 font-semibold text-ink disabled:opacity-60"
          disabled={pending}
          onClick={notNow}
        >
          {t(locale, "prompt.password.notNow")}
        </button>
      </div>
    </aside>
  );
}
