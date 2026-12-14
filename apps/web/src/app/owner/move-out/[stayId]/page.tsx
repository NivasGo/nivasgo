import { previewMoveOut, residentDetail } from "@nivasgo/api-client";
import { formatDayMonth, t } from "@nivasgo/i18n";
import { WEB_SESSION, sessionClient } from "@nivasgo/web-session";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { MoveOutForm } from "@/components/owner/MoveOutForm";
import { OwnerShell } from "@/components/owner/OwnerShell";
import { Alert, PageHeader } from "@/components/owner/ui";
import { getLocale } from "@/lib/locale";
import { ownerContext } from "@/lib/owner";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "oc.action.moveOut"), robots: { index: false, follow: false } };
}

export default async function MoveOutPage({ params }: { params: Promise<{ stayId: string }> }) {
  const { stayId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(stayId)) notFound();
  const locale = await getLocale();
  const ctx = await ownerContext(`/owner/move-out/${stayId}`);
  if (!ctx.canManage) redirect("/owner/beds");
  const api = await sessionClient(WEB_SESSION);
  const { data } = await residentDetail({ client: api, path: { stay_id: stayId } });
  if (!data) notFound();
  // Pending rent after the last period is prorated (moving out today); the form re-asks when the date changes.
  const preview = data.resident.move_out_date
    ? null
    : (await previewMoveOut({ client: api, path: { stay_id: stayId } })).data;
  const r = data.resident;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
  const first = r.full_name.split(" ")[0] ?? r.full_name;

  return (
    <OwnerShell ctx={ctx} locale={locale} active="beds">
      <Link href="/owner/beds" className="flex min-h-11 items-center">
        ← {t(locale, "oc.nav.beds")}
      </Link>
      <PageHeader
        title={t(locale, "oc.mo.title", { name: first, room: r.room_label, bed: r.bed_label })}
        sub={t(locale, "oc.mo.stayed", {
          from: formatDayMonth(locale, r.move_in_date),
          to: formatDayMonth(locale, r.expected_move_out_date ?? today),
        })}
      />
      {r.move_out_date ? (
        <Alert tone="warn">{t(locale, "error.stay_closed")}</Alert>
      ) : (
        <MoveOutForm
          locale={locale}
          stayId={stayId}
          propertyId={ctx.property?.id ?? ""}
          name={first}
          heldPaise={r.deposit_held_paise}
          pendingPaise={preview?.pending_rent_paise ?? r.pending_rent_paise}
          onlineMaxPaise={data.online_refund_max_paise ?? 0}
          today={today}
        />
      )}
    </OwnerShell>
  );
}
