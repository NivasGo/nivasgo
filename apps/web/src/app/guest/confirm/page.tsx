import { t } from "@nivasgo/i18n";
import type { Metadata } from "next";
import { AuthShell } from "@/components/auth/AuthShell";
import { GuestConfirm } from "@/components/auth/GuestConfirm";
import { getLocale } from "@/lib/locale";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "guest.confirmTitle"), robots: { index: false, follow: false } };
}

/**
 * The link in a guest's "Confirm your request" email (docs/adr/0036 §6). The token is used only when the person
 * presses the button (mail scanners that open links must not use it up), and it is never logged.
 */
export default async function GuestConfirmPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const locale = await getLocale();
  const { token } = await searchParams;
  return (
    <AuthShell locale={locale} title="guest.confirmTitle">
      <GuestConfirm locale={locale} token={token ?? ""} />
    </AuthShell>
  );
}
