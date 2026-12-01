import { t } from "@nivasgo/i18n";
import { AdminShell } from "@/components/AdminShell";
import { VerifyTotp } from "@/components/TotpForms";
import { requireAdmin } from "@/lib/guard";
import { getLocale } from "@/lib/locale";

export default async function VerifyPage() {
  await requireAdmin("verify");
  const locale = await getLocale();
  return (
    <AdminShell locale={locale}>
      <div className="mx-auto mt-6 w-full max-w-sm rounded-card border border-line bg-ground p-6">
        <h1 className="mb-4 text-[22px] font-bold leading-tight">{t(locale, "mfa.verifyTitle")}</h1>
        <VerifyTotp locale={locale} />
      </div>
    </AdminShell>
  );
}
