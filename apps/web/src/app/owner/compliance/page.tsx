import { compliance, type DocumentStatus } from "@nivasgo/api-client";
import { formatDayMonth, t, type Locale, type MessageKey } from "@nivasgo/i18n";
import { WEB_SESSION, sessionClient } from "@nivasgo/web-session";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { CctvForm, DocumentForm } from "@/components/owner/ComplianceForms";
import { OwnerShell } from "@/components/owner/OwnerShell";
import { Alert, Card, PageHeader } from "@/components/owner/ui";
import { getLocale } from "@/lib/locale";
import { ownerContext } from "@/lib/owner";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "oc.nav.compliance"), robots: { index: false } };
}

const TONE: Record<DocumentStatus["status"], string> = {
  valid: "text-available",
  expiring: "text-warn-text",
  unverified: "text-warn-text",
  expired: "text-danger",
  missing: "text-danger",
};

/** Turns a badge reason code ("fire_noc:expired", "cctv:2_not_working") into a sentence. */
function reasonText(locale: Locale, reason: string): string {
  const [what = "", why = ""] = reason.split(":");
  if (what === "cctv") {
    if (why === "never_checked") return t(locale, "oc.comp.why.neverChecked");
    if (why === "check_overdue") return t(locale, "oc.comp.why.overdue");
    const n = Number(why.split("_")[0]);
    return t(locale, "oc.comp.why.notWorking", { count: Number.isFinite(n) ? n : 0 });
  }
  return `${t(locale, `check.${what}` as MessageKey)} · ${t(locale, `comp.${why}` as MessageKey)}`;
}

/** Documents, the weekly CCTV check and the police register (docs/design/screens/owner/Compliance.dc.html). */
export default async function CompliancePage() {
  const locale = await getLocale();
  const ctx = await ownerContext("/owner/compliance");
  if (!ctx.canManage) redirect("/owner/beds");
  const p = ctx.property;
  const { data } = p
    ? await compliance({ client: await sessionClient(WEB_SESSION), path: { property_id: p.id } })
    : { data: undefined };
  const exportLink = (kind: string, language?: "te") =>
    `/owner/exports/${kind}?property=${p?.id ?? ""}${language ? `&language=${language}` : ""}`;

  return (
    <OwnerShell ctx={ctx} locale={locale} active="compliance">
      <PageHeader title={t(locale, "oc.nav.compliance")} sub={p?.name} />
      {!p || !data ? (
        <Alert tone="error">{t(locale, "search.error")}</Alert>
      ) : (
        <div className="flex flex-col gap-4">
          {data.badge?.eligible ? (
            <Alert tone="ok">{t(locale, "oc.comp.badgeOn")}</Alert>
          ) : (
            <Alert tone="warn">
              <p>{t(locale, "oc.comp.badgeOff")}</p>
              {data.badge && data.badge.reasons.length > 0 && (
                <ul className="mt-1 list-disc ps-5">
                  {data.badge.reasons.map((r) => (
                    <li key={r}>{reasonText(locale, r)}</li>
                  ))}
                </ul>
              )}
            </Alert>
          )}
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <Card title={t(locale, "oc.comp.documents")}>
              <ul className="flex flex-col divide-y divide-line">
                {data.documents.map((d) => (
                  <li
                    key={d.doc_type}
                    className="flex flex-wrap items-center justify-between gap-2 py-2"
                  >
                    <span className="font-medium">{t(locale, `check.${d.doc_type}`)}</span>
                    <span className={`text-caption font-semibold ${TONE[d.status]}`}>
                      {t(locale, `comp.${d.status}`)}
                      {d.expires_on && d.status !== "missing"
                        ? ` · ${t(locale, "check.validTill", { date: formatDayMonth(d.expires_on) })}`
                        : ""}
                    </span>
                    {d.rejection_reason && d.status === "missing" && (
                      <span className="w-full rounded-card-sm bg-warn-bg p-2 text-caption text-warn-text">
                        {t(locale, "oc.comp.rejected", { reason: d.rejection_reason })}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
              <h3 className="mt-2 font-semibold">{t(locale, "oc.comp.upload")}</h3>
              <DocumentForm
                locale={locale}
                propertyId={p.id}
                initialType={
                  data.documents.find((d) => d.status === "missing" || d.status === "expired")
                    ?.doc_type
                }
              />
            </Card>
            <div className="flex flex-col gap-4">
              <Card title={t(locale, "oc.comp.cctv")}>
                <p
                  className={
                    data.last_cctv &&
                    data.last_cctv.cameras_working === data.last_cctv.cameras_total
                      ? "text-available"
                      : "text-ink-700"
                  }
                >
                  {data.last_cctv
                    ? t(locale, "oc.comp.lastCheck", {
                        date: formatDayMonth(data.last_cctv.checked_at.slice(0, 10)),
                        working: data.last_cctv.cameras_working,
                        total: data.last_cctv.cameras_total,
                      })
                    : t(locale, "oc.comp.noCheck")}
                </p>
                <CctvForm
                  locale={locale}
                  propertyId={p.id}
                  lastTotal={data.last_cctv?.cameras_total}
                />
              </Card>
              <Card title={t(locale, "oc.export.title")}>
                <p className="text-caption text-ink-600">{t(locale, "oc.export.note")}</p>
                <ul className="flex flex-col">
                  <li>
                    <a
                      href={exportLink("resident-register.pdf")}
                      className="flex min-h-11 items-center text-teal-700 underline"
                    >
                      {t(locale, "oc.export.register")}
                    </a>
                  </li>
                  <li>
                    <a
                      href={exportLink("resident-register.pdf", "te")}
                      className="flex min-h-11 items-center text-teal-700 underline"
                    >
                      {t(locale, "oc.export.registerTe")}
                    </a>
                  </li>
                  <li>
                    <a
                      href={exportLink("resident-register.csv")}
                      className="flex min-h-11 items-center text-teal-700 underline"
                    >
                      {t(locale, "oc.export.registerCsv")}
                    </a>
                  </li>
                </ul>
              </Card>
            </div>
          </div>
        </div>
      )}
    </OwnerShell>
  );
}
