import { listResidents } from "@nivasgo/api-client";
import { formatPaise, t } from "@nivasgo/i18n";
import { WEB_SESSION, sessionClient } from "@nivasgo/web-session";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { OpButton } from "@/components/owner/OpButton";
import { OwnerShell } from "@/components/owner/OwnerShell";
import { Alert, Card, PageHeader } from "@/components/owner/ui";
import { getLocale } from "@/lib/locale";
import { ownerContext } from "@/lib/owner";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "payments"), robots: { index: false } };
}

/** Pending rent by resident, with a reminder to everyone who owes rent. */
export default async function PaymentsPage() {
  const locale = await getLocale();
  const ctx = await ownerContext("/owner/payments");
  if (!ctx.canManage) redirect("/owner/beds");
  const p = ctx.property;
  const { data } = p
    ? await listResidents({
        client: await sessionClient(WEB_SESSION),
        path: { property_id: p.id },
        query: { limit: 100 },
      })
    : { data: undefined };
  const owing = (data?.items ?? [])
    .filter((r) => r.pending_rent_paise > 0)
    .sort((a, b) => b.pending_rent_paise - a.pending_rent_paise);
  const total = owing.reduce((s, r) => s + r.pending_rent_paise, 0);

  return (
    <OwnerShell ctx={ctx} locale={locale} active="payments">
      <PageHeader
        title={t(locale, "payments")}
        sub={p?.name}
        actions={
          p && owing.length > 0 ? (
            <OpButton
              op={{ op: "remind", propertyId: p.id }}
              label={t(locale, "oc.remindAll")}
              done={t(locale, "oc.reminded", { count: owing.length })}
              locale={locale}
            />
          ) : undefined
        }
      />
      {!data ? (
        <Alert tone="error">{t(locale, "search.error")}</Alert>
      ) : (
        <Card title={t(locale, "pendingRent")}>
          {owing.length === 0 ? (
            <p className="text-ink-600">{t(locale, "oc.pay.empty")}</p>
          ) : (
            <>
              <p className="font-semibold">
                {t(locale, "oc.pay.total", { amount: formatPaise(total), count: owing.length })}
              </p>
              <ul className="flex flex-col divide-y divide-line">
                {owing.map((r) => (
                  <li
                    key={r.stay_id}
                    className="flex flex-wrap items-center justify-between gap-2 py-2"
                  >
                    <Link href={`/owner/residents?stay=${r.stay_id}`}>
                      {t(locale, "oc.room", { label: `${r.room_label} ${r.bed_label}` })} ·{" "}
                      {r.full_name}
                    </Link>
                    <b className="text-danger">{formatPaise(r.pending_rent_paise)}</b>
                  </li>
                ))}
              </ul>
            </>
          )}
        </Card>
      )}
    </OwnerShell>
  );
}
