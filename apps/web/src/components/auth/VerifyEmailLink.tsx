"use client";

import { errorMessage, t, type Locale } from "@nivasgo/i18n";
import Link from "next/link";
import { useState, useTransition } from "react";
import { verifyEmailLinkAction } from "@/app/login/actions";
import { ErrorNote, ui } from "@/components/auth/fields";

export function VerifyEmailLink({
  locale,
  token,
  accountHref = "/account",
}: {
  locale: Locale;
  token: string;
  accountHref?: string;
}) {
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (done) {
    return (
      <div className="flex flex-col gap-3">
        <p role="status">{t(locale, "email.verified")}</p>
        <Link href={accountHref} className="flex min-h-11 items-center font-semibold">
          {t(locale, "account.title")}
        </Link>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      <p className="text-ink-muted">{t(locale, "email.verifyExplain")}</p>
      <button
        type="button"
        className={ui.primary}
        disabled={pending || !token}
        onClick={() =>
          start(async () => {
            setError(null);
            const r = await verifyEmailLinkAction(token);
            if (r.ok) setDone(true);
            else setError(errorMessage(locale, r.code ?? "generic"));
          })
        }
      >
        {t(locale, "login.verify")}
      </button>
      <ErrorNote message={token ? error : errorMessage(locale, "link_invalid")} />
    </div>
  );
}
