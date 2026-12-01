import { t } from "@nivasgo/i18n";
import Link from "next/link";
import { LanguageSwitch } from "@/components/LanguageSwitch";
import { Logo } from "@/components/Logo";
import { OtpLoginForm } from "@/components/OtpLoginForm";
import { getLocale } from "@/lib/locale";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const locale = await getLocale();
  const { next } = await searchParams;
  const safeNext = next?.startsWith("/") && !next.startsWith("//") ? next : undefined;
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
      <main className="mx-auto mt-10 w-full max-w-sm px-4">
        <div className="rounded-card border border-line bg-ground p-6">
          <h1 className="mb-5 text-[22px] font-bold">{t(locale, "login.title")}</h1>
          <OtpLoginForm locale={locale} next={safeNext} />
        </div>
      </main>
    </div>
  );
}
