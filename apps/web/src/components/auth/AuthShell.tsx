import { t, type Locale, type MessageKey } from "@nivasgo/i18n";
import { safeRedirectPath } from "@nivasgo/web-session/redirect";
import Link from "next/link";
import type { ReactNode } from "react";
import { LanguageSwitch } from "@/components/LanguageSwitch";
import { Logo } from "@/components/Logo";

/** Frame of the log in, sign up and verify-email pages, with the link to the other one. */
export function AuthShell({
  locale,
  title,
  children,
  other,
}: {
  locale: Locale;
  title: MessageKey;
  children: ReactNode;
  other?: { question: MessageKey; href: string; text: MessageKey };
}) {
  return (
    <div className="min-h-dvh bg-ground-muted">
      <header className="border-b border-line bg-ground">
        <div className="mx-auto flex h-16 max-w-[1200px] items-center justify-between px-4 sm:px-6">
          <Link href="/" className="no-underline">
            <Logo />
          </Link>
          <LanguageSwitch current={locale} label={t(locale, "language.switch")} />
        </div>
      </header>
      <main className="mx-auto mt-10 w-full max-w-sm px-4 pb-10">
        <div className="rounded-card border border-line bg-ground p-6">
          <h1 className="mb-5 text-[22px] font-bold">{t(locale, title)}</h1>
          {children}
        </div>
        {other && (
          <p className="mt-4 flex flex-wrap items-center justify-center gap-1 text-caption text-ink-700">
            {t(locale, other.question)}
            <Link href={other.href} className="flex min-h-11 items-center font-semibold">
              {t(locale, other.text)}
            </Link>
          </p>
        )}
      </main>
    </div>
  );
}

/** A same-site path to go back to after logging in, or undefined. */
/** Only a path on this site (no open redirect): packages/web-session/src/redirect.ts, unit-tested. */
export function safeNext(next: string | undefined): string | undefined {
  return safeRedirectPath(next);
}

export const withNext = (path: string, next?: string) =>
  next ? `${path}?next=${encodeURIComponent(next)}` : path;
