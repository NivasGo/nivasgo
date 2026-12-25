import { getComplaint, listTaskAssignees } from "@nivasgo/api-client";
import { errorMessage, formatDayMonth, formatPaise, t, type MessageKey } from "@nivasgo/i18n";
import { WEB_SESSION, sessionClient } from "@nivasgo/web-session";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  assignComplaintAction,
  repairCostAction,
  updateComplaintAction,
} from "@/app/owner/complaints/actions";
import { ComplaintTimeline, openFor, statusTone, whereText } from "@/components/ComplaintTimeline";
import { Select } from "@/components/ui/Select";
import { OwnerShell } from "@/components/owner/OwnerShell";
import { Alert, Card, PageHeader, StatusPill, btn, input } from "@/components/owner/ui";
import { getLocale } from "@/lib/locale";
import { ownerContext } from "@/lib/owner";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "oc.nav.complaints"), robots: { index: false, follow: false } };
}

const OPEN = ["open", "assigned", "in_progress", "reopened"];
const lbl = "flex min-w-0 flex-col gap-1";

/** One complaint: what the resident wrote, the photo, who has it, the timeline, and the next step. */
export default async function ComplaintPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ saved?: string; error?: string }>;
}) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const sp = await searchParams;
  const locale = await getLocale();
  const ctx = await ownerContext(`/owner/complaints/${id}`);
  const client = await sessionClient(WEB_SESSION);
  const { data: c } = await getComplaint({ client, path: { complaint_id: id } });
  if (!c) notFound();
  const headers = { "x-operator-id": ctx.property?.operator_id ?? "" };
  const team = ctx.canManage
    ? ((await listTaskAssignees({ client, headers })).data?.items ?? [])
    : [];
  const open = OPEN.includes(c.status);
  const error = sp.error && /^[a-z_]{2,40}$/.test(sp.error) ? sp.error : null;
  const saved = sp.saved === "updated" || sp.saved === "cost" ? sp.saved : null;

  return (
    <OwnerShell ctx={ctx} locale={locale} active="complaints">
      <Link href="/owner/complaints" className="flex min-h-11 items-center self-start">
        ← {t(locale, "oc.nav.complaints")}
      </Link>
      <PageHeader
        title={`${t(locale, `cp.cat.${c.category}`)} · ${whereText(locale, c)}`}
        sub={`${c.ref} · ${c.property_name} · ${t(locale, "cp.raised", { date: formatDayMonth(locale, c.created_at) })}`}
      />
      {saved && (
        <Alert tone="ok">{t(locale, saved === "cost" ? "cp.costSaved" : "cp.updated")}</Alert>
      )}
      {error && <Alert tone="error">{errorMessage(locale, error)}</Alert>}

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1fr_23.75rem]">
        <div className="flex flex-col gap-4">
          <Card>
            <p className="flex flex-wrap items-center gap-2">
              <StatusPill tone={statusTone(c.status)}>
                {t(locale, `cp.status.${c.status}`)}
              </StatusPill>
              {open && (
                <span className="text-small text-ink-muted">{openFor(locale, c.open_days)}</span>
              )}
            </p>
            <p className="break-words">{c.description}</p>
            {c.photo_upload_id && (
              <a
                href={`/owner/files/${c.photo_upload_id}`}
                className={`${btn.secondary} self-start`}
              >
                {t(locale, "cp.viewPhoto")}
              </a>
            )}
            <p className="text-small text-ink-muted">
              {c.assignee
                ? t(locale, "cp.assignedTo", {
                    name: c.assignee.name ?? t(locale, `role.${c.assignee.role}`),
                  })
                : t(locale, "cp.notAssigned")}
            </p>
          </Card>
          <Card title={t(locale, "cp.timeline")}>
            <ComplaintTimeline locale={locale} events={c.events ?? []} viewer="team" />
          </Card>
        </div>

        <div className="flex flex-col gap-4">
          {open && ctx.canManage && (
            <Card title={t(locale, "cp.assignTo")}>
              <form action={assignComplaintAction.bind(null, c.id)} className="flex flex-col gap-3">
                <Select
                  name="assignee_id"
                  required
                  defaultValue={c.assignee?.id ?? ""}
                  ariaLabel={t(locale, "cp.assignTo")}
                  label={t(locale, "cp.assignTo")}
                  locale={locale}
                  placeholder={t(locale, "cp.notAssigned")}
                  className={input}
                  options={team.map((p) => ({
                    value: p.id,
                    label: t(locale, "tasks.assignedTo", {
                      name: p.name ?? t(locale, `role.${p.role}`),
                      role: t(locale, `role.${p.role}`),
                    }),
                  }))}
                />
                <label className={lbl}>
                  <span className="font-medium">{t(locale, "cp.note")}</span>
                  <input name="note" maxLength={500} className={input} />
                </label>
                <button type="submit" className={`${btn.secondary} self-start`}>
                  {t(locale, "cp.assign")}
                </button>
              </form>
            </Card>
          )}
          {(open || (c.status === "resolved" && ctx.canManage)) && (
            <Card title={t(locale, "cp.update")}>
              <form action={updateComplaintAction.bind(null, c.id)} className="flex flex-col gap-3">
                <label className={lbl}>
                  <span className="font-medium">{t(locale, "cp.note")}</span>
                  <input name="note" maxLength={500} className={input} />
                </label>
                <div className="flex flex-wrap gap-2">
                  {open && c.status !== "in_progress" && (
                    <button
                      type="submit"
                      name="status"
                      value="in_progress"
                      className={btn.secondary}
                    >
                      {t(locale, "cp.markInProgress")}
                    </button>
                  )}
                  {open && (
                    <button type="submit" name="status" value="resolved" className={btn.primary}>
                      {t(locale, "cp.markResolved")}
                    </button>
                  )}
                  {ctx.canManage && (
                    <button type="submit" name="status" value="closed" className={btn.secondary}>
                      {t(locale, "cp.close")}
                    </button>
                  )}
                </div>
              </form>
            </Card>
          )}
          {ctx.canManage && (
            <Card title={t(locale, "cp.cost.title")} id="repair-cost">
              {(c.repair_costs ?? []).length > 0 && (
                <ul className="flex flex-col gap-1">
                  {(c.repair_costs ?? []).map((r) => (
                    <li key={r.ref} className="flex justify-between gap-2 tabular-nums">
                      <span>
                        {r.ref} · {formatDayMonth(locale, r.entry_date)}
                        {r.vendor ? ` · ${r.vendor}` : ""}
                      </span>
                      <b>{formatPaise(r.amount_paise)}</b>
                    </li>
                  ))}
                </ul>
              )}
              <p className="text-small text-ink-muted">{t(locale, "cp.cost.help")}</p>
              <form action={repairCostAction.bind(null, c.id)} className="flex flex-col gap-3">
                <label className={lbl}>
                  <span className="font-medium">{t(locale, "book.form.amount")}</span>
                  <input
                    name="amount"
                    required
                    inputMode="decimal"
                    pattern="[0-9,]{1,12}(\.[0-9]{1,2})?"
                    autoComplete="off"
                    className={`${input} tabular-nums`}
                  />
                </label>
                <fieldset className="flex flex-col gap-1">
                  <legend className="font-medium">{t(locale, "book.form.paidBy")}</legend>
                  <div className="flex flex-wrap gap-x-4">
                    {(["cash", "upi", "bank", "card"] as const).map((m) => (
                      <label key={m} className="flex min-h-11 items-center gap-2">
                        <input
                          type="radio"
                          name="method"
                          value={m}
                          defaultChecked={m === "cash"}
                          className="size-5"
                        />
                        {t(locale, `method.${m}` as MessageKey)}
                      </label>
                    ))}
                  </div>
                </fieldset>
                <label className={lbl}>
                  <span className="font-medium">{t(locale, "cp.cost.vendor")}</span>
                  <input name="vendor" maxLength={80} className={input} />
                </label>
                <button type="submit" className={`${btn.secondary} self-start`}>
                  {t(locale, "cp.cost.save")}
                </button>
              </form>
            </Card>
          )}
        </div>
      </div>
    </OwnerShell>
  );
}
