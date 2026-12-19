import { t, type Locale } from "@nivasgo/i18n";
import Link from "next/link";

/** "Have an account? Log in": top right on laptops (`topRight`), under the form on phones (`phone`). */
export function HaveAccount({
  locale,
  href,
  phone = false,
}: {
  locale: Locale;
  href: string;
  phone?: boolean;
}) {
  return (
    <p
      className={`flex flex-wrap items-center gap-x-1 text-ink-muted ${phone ? "justify-center lg:hidden" : ""}`}
    >
      {t(locale, "signup.haveAccount")}
      <Link href={href} className="flex min-h-11 items-center font-semibold text-accent-text">
        {t(locale, "login")}
      </Link>
    </p>
  );
}
