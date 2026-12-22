import {
  adminPayments,
  financeSummary,
  getPlatformFee,
  paymentAccounts,
} from "@nivasgo/api-client";
import { formatPaise, t, type MessageKey } from "@nivasgo/i18n";
import { hasRole } from "@nivasgo/web-session";
import { reconcileAction, refundAction, setFeeAction } from "@/app/actions";
import { AdminShell } from "@/components/AdminShell";
import { Controls } from "./Controls";
import { OwnerSetup } from "./OwnerSetup";
import {
  Card,
  Empty,
  Pager,
  ReasonForm,
  Stat,
  Tabs,
  btn,
  input,
  when,
  withQuery,
} from "@/components/ui";
import { adminPage, errorCode } from "@/lib/admin";

const PAY_STATUSES = ["created", "pending", "paid", "failed", "expired", "refunded"] as const;
type PayStatus = (typeof PAY_STATUSES)[number];
const PURPOSES = ["booking_amount", "rent", "deposit"] as const;

/** Finance & payouts: payments and refunds, reconciliation, operators' payout accounts, platform fee. */
export default async function FinancePage({
  searchParams,
}: {
  searchParams: Promise<{
    view?: string;
    status?: string;
    reference?: string;
    q?: string;
    cursor?: string;
    error?: string;
    change?: string;
    operator?: string;
    purpose?: string;
  }>;
}) {
  const { user, locale, client } = await adminPage("/finance");
  const sp = await searchParams;
  const view =
    sp.view === "accounts" || sp.view === "fee" || sp.view === "controls" ? sp.view : "payments";
  // A refused account-change approval is shown next to that change (OwnerSetup), not at the page top.
  const changeError = view === "accounts" && sp.change ? errorCode(sp.error) : null;
  const shell = (children: React.ReactNode) => (
    <AdminShell
      locale={locale}
      user={user}
      current="/finance"
      title={t(locale, "admin.nav.finance")}
      error={changeError ? null : errorCode(sp.error)}
    >
      <Tabs
        locale={locale}
        label={t(locale, "admin.nav.finance")}
        current={view}
        tabs={[
          { key: "payments", href: "/finance", text: "admin.fin.payments" },
          { key: "controls", href: "/finance?view=controls", text: "admin.ctl.title" },
          { key: "accounts", href: "/finance?view=accounts", text: "admin.fin.accounts" },
          { key: "fee", href: "/finance?view=fee", text: "admin.fin.fee" },
        ]}
      />
      {children}
    </AdminShell>
  );

  if (view === "accounts") {
    const q = (sp.q ?? "").slice(0, 60);
    const { data } = await paymentAccounts({ client, query: { q: q || undefined } });
    return shell(
      <>
        <p className="text-small text-ink-muted">{t(locale, "admin.op.intro")}</p>
        <form className="flex flex-wrap gap-2" action="/finance">
          <input type="hidden" name="view" value="accounts" />
          <input
            name="q"
            defaultValue={q}
            placeholder={t(locale, "admin.fin.findOperator")}
            aria-label={t(locale, "admin.fin.findOperator")}
            className={`${input} flex-1`}
          />
          <button type="submit" className={btn.secondary}>
            {t(locale, "admin.find")}
          </button>
        </form>
        {data?.length === 0 && <Empty locale={locale} />}
        <OwnerSetup
          locale={locale}
          client={client}
          accounts={data ?? []}
          changeError={changeError && sp.change ? { id: sp.change, code: changeError } : null}
        />
      </>,
    );
  }

  if (view === "controls") {
    const { data: operators } = await paymentAccounts({ client, query: {} });
    return shell(
      <Controls
        locale={locale}
        client={client}
        operators={operators ?? []}
        check={{ operator: sp.operator, purpose: sp.purpose }}
      />,
    );
  }

  if (view === "fee") {
    const { data: fee } = await getPlatformFee({ client });
    const canSet = hasRole(user, "platform_admin");
    return shell(
      <Card>
        <p>{t(locale, "admin.fin.feeHelp")}</p>
        {fee && (
          <form action={setFeeAction} className="flex flex-col gap-3">
            <label className="flex min-h-11 items-center gap-2">
              <input
                type="checkbox"
                name="enabled"
                defaultChecked={fee.enabled}
                disabled={!canSet}
                className="size-5 accent-ink"
              />
              {t(locale, "admin.fin.feeOn")}
            </label>
            <label className="flex flex-col gap-1">
              <span>{t(locale, "admin.fin.feeBps")}</span>
              <input
                name="fee_bps"
                type="number"
                min={0}
                max={1000}
                defaultValue={fee.fee_bps}
                disabled={!canSet}
                className={`${input} w-32`}
              />
            </label>
            <fieldset className="flex flex-wrap gap-3">
              <legend className="mb-1">{t(locale, "admin.fin.feeAppliesTo")}</legend>
              {PURPOSES.map((p) => (
                <label key={p} className="flex min-h-11 items-center gap-2">
                  <input
                    type="checkbox"
                    name="applies_to"
                    value={p}
                    defaultChecked={fee.applies_to.includes(p)}
                    disabled={!canSet}
                    className="size-5 accent-ink"
                  />
                  {t(locale, `admin.fin.purpose.${p}`)}
                </label>
              ))}
            </fieldset>
            {canSet ? (
              <button type="submit" className={`${btn.primary} self-start`}>
                {t(locale, "admin.save")}
              </button>
            ) : (
              <p className="text-small text-ink-muted">{t(locale, "admin.fin.feeAdminOnly")}</p>
            )}
          </form>
        )}
      </Card>,
    );
  }

  const status = PAY_STATUSES.includes(sp.status as PayStatus)
    ? (sp.status as PayStatus)
    : undefined;
  // People quote the readable reference (PY-…); the ng_ one still finds the payment for support.
  const typed = sp.reference?.trim() ?? "";
  const ref = /^PY-[2-9A-HJ-NP-Z]{6}$/i.test(typed) ? typed.toUpperCase() : undefined;
  const reference = /^ng_[0-9a-f]{24}$/.test(typed) ? typed : undefined;
  const [{ data: s }, { data }] = await Promise.all([
    financeSummary({ client }),
    adminPayments({ client, query: { status, reference, ref, cursor: sp.cursor, limit: 20 } }),
  ]);
  const items = data?.items ?? [];

  return shell(
    <>
      {s && s.refunds_stuck > 0 && (
        <p role="alert" className="rounded-card bg-warn-bg p-3 text-warn-text">
          {t(locale, "admin.fin.refundsStuckAlert", { count: s.refunds_stuck })}
        </p>
      )}
      {s && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label={t(locale, "admin.fin.paid30")} value={formatPaise(s.paid_30d_paise)} />
          <Stat
            label={t(locale, "admin.fin.refunded30")}
            value={formatPaise(s.refunded_30d_paise)}
          />
          <Stat label={t(locale, "admin.fin.stuck")} value={s.orders_stuck} />
          <Stat
            label={t(locale, "admin.fin.refundsOpen")}
            value={`${s.refunds_open} · ${s.refund_attempts_open}`}
          />
          <Stat label={t(locale, "admin.fin.refundsFailed")} value={s.refunds_failed} />
          <Stat
            label={t(locale, "admin.fin.accountsActive")}
            value={`${s.accounts_active} / ${s.accounts_active + s.accounts_pending + s.accounts_suspended}`}
            href="/finance?view=accounts"
          />
          <Stat label={t(locale, "admin.fin.provider")} value={s.provider} />
        </div>
      )}
      <form action={reconcileAction}>
        <button type="submit" className={btn.secondary}>
          {t(locale, "admin.fin.reconcile")}
        </button>
      </form>
      <form className="flex flex-wrap gap-2" action="/finance">
        <input
          name="reference"
          defaultValue={ref}
          placeholder={t(locale, "admin.fin.reference")}
          aria-label={t(locale, "admin.fin.reference")}
          className={`${input} flex-1`}
        />
        <select
          name="status"
          defaultValue={status ?? ""}
          aria-label={t(locale, "admin.bk.status")}
          className={input}
        >
          <option value="">{t(locale, "admin.bk.anyStatus")}</option>
          {PAY_STATUSES.map((p) => (
            <option key={p} value={p}>
              {t(locale, `admin.pay.${p}`)}
            </option>
          ))}
        </select>
        <button type="submit" className={btn.secondary}>
          {t(locale, "admin.find")}
        </button>
      </form>
      {!data && <p role="alert">{t(locale, "search.error")}</p>}
      {data && items.length === 0 && <Empty locale={locale} />}
      <ul className="flex flex-col gap-3">
        {items.map((p) => (
          <li key={p.reference}>
            <Card>
              <p className="font-semibold">
                {formatPaise(p.amount_paise)} · {t(locale, `admin.pay.${p.status}` as MessageKey)}
                {p.refund_status &&
                  ` · ${t(locale, "admin.fin.refund")} ${t(locale, `admin.refund.${p.refund_status}` as MessageKey)}`}
              </p>
              <p className="text-small text-ink-muted">
                {t(locale, `admin.fin.purpose.${p.purpose}` as MessageKey)} · {p.property} ·{" "}
                {p.operator} · {p.provider} · {when(locale, p.created_at)}
                {p.platform_fee_paise > 0 &&
                  ` · ${t(locale, "admin.fin.feeTaken", { fee: formatPaise(p.platform_fee_paise) })}`}
              </p>
              <p className="text-small text-ink-muted tabular-nums">
                {p.ref}
                {p.refund_ref && ` · ${p.refund_ref}`}
              </p>
              {p.status === "paid" && (
                <ReasonForm
                  action={refundAction.bind(null, p.reference)}
                  locale={locale}
                  label="admin.reasonPayer"
                  button="admin.fin.refundFull"
                />
              )}
            </Card>
          </li>
        ))}
      </ul>
      <Pager
        locale={locale}
        href={
          data?.next_cursor
            ? withQuery("/finance", { status, reference, cursor: data.next_cursor })
            : null
        }
      />
    </>,
  );
}
