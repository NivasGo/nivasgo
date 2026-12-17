import { t } from "@nivasgo/i18n";
import { WEB_SESSION, currentUser, hasRole } from "@nivasgo/web-session";
import type { Metadata } from "next";
import Link from "next/link";
import { OnboardingForm } from "@/components/owner/OnboardingForm";
import { PublicShell } from "@/components/PublicShell";
import { cityOptions } from "@/lib/city-options";
import { getLocale } from "@/lib/locale";
import { getCity } from "@/lib/site";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return {
    title: t(locale, "ob.title"),
    description: t(locale, "ob.intro"),
    alternates: { canonical: "/list-your-pg" },
  };
}

const cta =
  "flex h-11 items-center self-start rounded-chip bg-ink px-5 font-semibold text-surface no-underline hover:text-surface hover:bg-ink-hover";

/** Owner sign-up. Visitors log in first; existing owners and staff go to the console. */
export default async function ListYourPgPage() {
  const locale = await getLocale();
  const cityCookie = await getCity();
  const user = await currentUser(WEB_SESSION);
  let body;

  if (!user) {
    body = (
      <>
        <p>{t(locale, "ob.loginFirst")}</p>
        <div className="flex flex-wrap gap-3">
          <Link href="/owner/signup" className={cta}>
            {t(locale, "signup")}
          </Link>
          <Link
            href="/owner/login?next=/list-your-pg"
            className="flex h-11 items-center self-start rounded-chip border border-line-input px-5 font-semibold text-ink no-underline"
          >
            {t(locale, "login")}
          </Link>
        </div>
      </>
    );
  } else if (hasRole(user, "owner", "warden", "staff")) {
    body = (
      <>
        <p>{t(locale, "ob.alreadyOwner")}</p>
        <Link href="/owner" className={cta}>
          {t(locale, "ob.goConsole")}
        </Link>
      </>
    );
  } else {
    const options = await cityOptions(locale, cityCookie);
    body =
      options.length === 0 ? (
        <p role="alert">{t(locale, "search.error")}</p>
      ) : (
        <OnboardingForm
          locale={locale}
          cities={options}
          defaultName={user.name ?? ""}
          defaultBusiness={user.signup_business_name ?? ""}
          defaultEmail={user.email ?? ""}
        />
      );
  }

  return (
    <PublicShell locale={locale} city={cityCookie}>
      <div className="mx-auto flex max-w-[45rem] flex-col gap-4 px-4 py-8 sm:px-6">
        <h1 className="type-h1">{t(locale, "ob.title")}</h1>
        <p className="text-ink-muted">{t(locale, "ob.intro")}</p>
        {body}
      </div>
    </PublicShell>
  );
}
