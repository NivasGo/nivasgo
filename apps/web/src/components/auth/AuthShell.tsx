import { t, type Locale, type MessageKey } from "@nivasgo/i18n";
import { safeRedirectPath } from "@nivasgo/web-session/redirect";
import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";
import { LanguageMenu } from "@/components/LanguageMenu";
import { OwnerArt } from "@/components/auth/OwnerArt";
import { Logo } from "@/components/Logo";

/**
 * Frame of the log in, sign up and verify-email pages. Desktop: the form on the left (max 27.5rem) and a
 * photo (owners: a drawing of a shared room) on the right with three reasons over a soft overlay. Phones: the form only, the photo as a slim
 * banner on top. The link to the other page ("New to NivasGo? Sign up") sits under the form.
 */
export function AuthShell({
  locale,
  title,
  children,
  other,
  audience = "tenant",
}: {
  locale: Locale;
  title: MessageKey;
  children: ReactNode;
  other?: { question: MessageKey; href: string; text: MessageKey };
  /** owner: the shared-room drawing instead of the room photo (owner walk fixes 2026-12-07). */
  audience?: "tenant" | "owner";
}) {
  const owner = audience === "owner";
  const reasons: MessageKey[] = [
    "auth.reason.verified",
    "auth.reason.availability",
    "auth.reason.brokerage",
  ];
  return (
    <div className="grid min-h-dvh bg-surface lg:grid-cols-2">
      <div className="flex min-w-0 flex-col">
        <header className="flex h-header items-center justify-between px-5 md:px-10">
          <Link href="/" className="flex min-h-11 items-center no-underline" aria-label="NivasGo">
            <Logo />
          </Link>
          <LanguageMenu current={locale} label={t(locale, "language.switch")} />
        </header>
        <div
          data-testid="auth-art"
          className="relative mx-5 h-28 overflow-hidden rounded-panel lg:hidden"
        >
          {owner ? (
            <OwnerArt crop className="absolute inset-0 size-full" />
          ) : (
            <Image
              src={PHOTO}
              alt=""
              fill
              sizes="100vw"
              priority
              unoptimized
              className="object-cover"
            />
          )}
        </div>
        <main
          id="main"
          className="mx-auto w-full max-w-[27.5rem] flex-1 px-5 pb-10 pt-6 md:pb-14 md:pt-8"
        >
          <h1 className="type-h1 mb-8">{t(locale, title)}</h1>
          {children}
          {other && (
            <p className="mt-8 flex flex-wrap items-center gap-1 text-ink-muted">
              {t(locale, other.question)}
              <Link href={other.href} className="flex min-h-11 items-center font-semibold text-ink">
                {t(locale, other.text)}
              </Link>
            </p>
          )}
        </main>
      </div>
      <aside className="relative m-4 hidden overflow-hidden rounded-hero lg:block" aria-hidden>
        {owner ? (
          <OwnerArt className="absolute inset-0 size-full" />
        ) : (
          <Image
            src={PHOTO}
            alt=""
            fill
            sizes="50vw"
            priority
            unoptimized
            className="object-cover"
          />
        )}
        <div className="absolute inset-0 bg-linear-to-t from-ink/80 via-ink/20 to-transparent" />
        <ul className="absolute inset-x-0 bottom-0 flex flex-col gap-3 p-10 text-surface">
          {reasons.map((r) => (
            <li key={r} className="flex items-center gap-3 text-lead font-semibold">
              <span className="flex size-8 items-center justify-center rounded-chip bg-surface/15">
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.4"
                >
                  <path d="M5 12l5 5 9-10" />
                </svg>
              </span>
              {t(locale, r)}
            </li>
          ))}
        </ul>
      </aside>
    </div>
  );
}

// A bright room, no people (docs/design/photos, processed by apps/api/scripts/site_photos.py).
const PHOTO = "/site/room-white-linen.webp";

/** A same-site path to go back to after logging in, or undefined. */
/** Only a path on this site (no open redirect): packages/web-session/src/redirect.ts, unit-tested. */
export function safeNext(next: string | undefined): string | undefined {
  return safeRedirectPath(next);
}

export const withNext = (path: string, next?: string) =>
  next ? `${path}?next=${encodeURIComponent(next)}` : path;
