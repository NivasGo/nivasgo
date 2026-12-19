import { t, type Locale } from "@nivasgo/i18n";
import Link from "next/link";

/**
 * The links under the log in form (approved canvas 2026-12-19). Laptop: "New to NivasGo? Create an account" and
 * "Own a property? List your property" as two lines of text. Phones: a "Create an account" button, then the
 * property link, pinned to the bottom of the sheet.
 */
export function LoginFooter({
  locale,
  signupHref,
  listHref,
}: {
  locale: Locale;
  signupHref: string;
  listHref: string;
}) {
  const link = "flex min-h-11 items-center font-semibold text-accent-text";
  return (
    <>
      <p className="hidden flex-wrap items-center gap-x-1 lg:flex">
        {t(locale, "login.noAccount")}
        <Link href={signupHref} className={link}>
          {t(locale, "login.createAccount")}
        </Link>
      </p>
      <Link
        href={signupHref}
        className="flex h-12 items-center justify-center rounded-chip border border-ink font-semibold text-ink no-underline lg:hidden"
      >
        {t(locale, "login.createAccount")}
      </Link>
      <p className="flex flex-wrap items-center justify-center gap-x-1 text-small text-ink-muted lg:justify-start lg:text-body">
        {t(locale, "login.ownQuestion")}
        <Link href={listHref} className={link}>
          {t(locale, "listYourPg")}
        </Link>
      </p>
    </>
  );
}
