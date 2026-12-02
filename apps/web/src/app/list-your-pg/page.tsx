import { listCities, listLocalities } from "@nivasgo/api-client";
import { t } from "@nivasgo/i18n";
import { WEB_SESSION, currentUser, hasRole } from "@nivasgo/web-session";
import type { Metadata } from "next";
import Link from "next/link";
import { OnboardingForm, type CityOption } from "@/components/owner/OnboardingForm";
import { PublicShell } from "@/components/PublicShell";
import { publicClient } from "@/lib/api";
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
  "flex h-11 items-center self-start rounded-control bg-teal-700 px-5 font-semibold text-ground no-underline hover:text-ground";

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
            className="flex h-11 items-center self-start rounded-control border border-line-input px-5 font-semibold text-ink-900 no-underline"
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
    const client = publicClient(3600);
    const { data: cities } = await listCities({ client });
    const options: CityOption[] = await Promise.all(
      (cities ?? []).map(async (c) => {
        const { data } = await listLocalities({ client, path: { city: c.slug } });
        return {
          slug: c.slug,
          name: locale === "te" && c.name_te ? c.name_te : c.name,
          localities: (data ?? []).map((l) => ({
            slug: l.slug,
            name: locale === "te" && l.name_te ? l.name_te : l.name,
          })),
        };
      }),
    );
    options.sort((a, b) => (a.slug === cityCookie ? -1 : b.slug === cityCookie ? 1 : 0));
    body =
      options.length === 0 ? (
        <p role="alert">{t(locale, "search.error")}</p>
      ) : (
        <OnboardingForm locale={locale} cities={options} defaultName={user.name ?? ""} />
      );
  }

  return (
    <PublicShell locale={locale} city={cityCookie}>
      <div className="mx-auto flex max-w-[720px] flex-col gap-4 px-4 py-8 sm:px-6">
        <h1 className="text-title font-bold">{t(locale, "ob.title")}</h1>
        <p className="text-ink-700">{t(locale, "ob.intro")}</p>
        {body}
      </div>
    </PublicShell>
  );
}
