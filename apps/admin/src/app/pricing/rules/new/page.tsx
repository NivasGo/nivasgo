import { t } from "@nivasgo/i18n";
import { hasRole } from "@nivasgo/web-session";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AdminShell } from "@/components/AdminShell";
import { PricingTabs } from "@/components/pricing";
import { RuleForm } from "@/components/RuleForm";
import { adminPage, errorCode } from "@/lib/admin";

/** A new pricing rule, saved as a draft (platform admins only; docs/adr/0031). */
export default async function NewRulePage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { user, locale, client } = await adminPage("/pricing");
  if (!hasRole(user, "platform_admin")) redirect("/pricing/rules");
  return (
    <AdminShell
      locale={locale}
      user={user}
      current="/pricing"
      title={t(locale, "admin.pr.newRule")}
      error={errorCode((await searchParams).error)}
    >
      <PricingTabs locale={locale} current="rules" />
      <Link href="/pricing/rules" className="flex min-h-11 items-center self-start">
        ← {t(locale, "admin.pr.back")}
      </Link>
      <RuleForm locale={locale} client={client} rule={null} editable />
    </AdminShell>
  );
}
