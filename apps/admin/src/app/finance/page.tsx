import {
  adminPayments,
  financeSummary,
  getBookingUpi,
  getPlatformFee,
  paymentAccounts,
} from "@nivasgo/api-client";
import { formatPaise, t, type MessageKey } from "@nivasgo/i18n";
import { hasRole } from "@nivasgo/web-session";
import {
  bookingUpiAction,
  reconcileAction,
  refundAction,
  setAccountAction,
  setFeeAction,
} from "@/app/actions";
import { AdminShell } from "@/components/AdminShell";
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
  }>;
}) {
  const { user, locale, client } = await adminPage("/finance");
  const sp = await searchParams;
  const view = sp.view === "accounts" || sp.view === "fee" ? sp.view : "payments";
  const shell = (children: React.ReactNode) => (
    <AdminShell
      locale={locale}
      user={user}
      current="/finance"
      title={t(locale, "admin.nav.finance")}
      error={errorCode(sp.error)}
    >
      <Tabs
        locale={locale}
        label={t(locale, "admin.nav.finance")}
        current={view}
        tabs={[
          { key: "payments", href: "/finance", text: "admin.fin.payments" },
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
    // Where each operator stands on booking amounts by UPI (track record, or allowed early by NivasGo).
    const track = new Map(
      await Promise.all(
        (data ?? []).map(
          async (a) =>
            [
              a.operator_id,
              (await getBookingUpi({ client, path: { operator_id: a.operator_id } })).data,
            ] as const,
        ),
      ),
    );
    return shell(
      <>
        <p className="text-small text-ink-muted">{t(locale, "admin.fin.accountsHelp")}</p>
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
        <ul className="flex flex-col gap-3">
          {(data ?? []).map((a) => (
            <li key={a.operator_id}>
              <Card>
                <p className="font-semibold">
                  {a.operator}{" "}
                  <span className="font-normal text-ink-muted">
                    · {t(locale, "admin.fin.properties", { n: a.properties })} ·{" "}
                    {a.status
                      ? `${a.provider} ${a.provider_account_id} · ${t(locale, `admin.fin.acct.${a.status}` as MessageKey)}`
                      : t(locale, "admin.fin.noAccount")}
                  </span>
                </p>
                <form
                  action={setAccountAction.bind(null, a.operator_id)}
                  className="flex flex-wrap gap-2"
                >
                  <select
                    name="provider"
                    defaultValue={a.provider === "cashfree" ? "cashfree" : "razorpay"}
                    aria-label={t(locale, "admin.fin.provider")}
                    className={input}
                  >
                    <option value="razorpay">Razorpay Route</option>
                    <option value="cashfree">Cashfree Easy Split</option>
                  </select>
                  <input
                    name="provider_account_id"
                    required
                    pattern="[A-Za-z0-9_\-]{3,64}"
                    defaultValue={a.provider_account_id ?? ""}
                    placeholder={t(locale, "admin.fin.accountId")}
                    aria-label={t(locale, "admin.fin.accountId")}
                    className={`${input} flex-1`}
                  />
                  <input
                    name="bank_last4"
                    pattern="[0-9]{4}"
                    defaultValue={a.bank_last4 ?? ""}
                    placeholder={t(locale, "admin.fin.last4")}
                    aria-label={t(locale, "admin.fin.last4")}
                    className={`${input} w-28`}
                  />
                  <select
                    name="status"
                    defaultValue={a.status ?? "pending"}
                    aria-label={t(locale, "admin.fin.accountStatus")}
                    className={input}
                  >
                    {(["pending", "active", "suspended"] as const).map((s) => (
                      <option key={s} value={s}>
                        {t(locale, `admin.fin.acct.${s}`)}
                      </option>
                    ))}
                  </select>
                  <button type="submit" className={btn.primary}>
                    {t(locale, "admin.save")}
                  </button>
                </form>
                {/* Booking amounts by UPI for a new owner (ADR 0034): allow early, with a reason; audit-logged. */}
                <div className="flex flex-col gap-2">
                  <p className="font-semibold">{t(locale, "admin.upi.early")}</p>
                  <p className="text-small text-ink-muted">{t(locale, "admin.upi.earlyHelp")}</p>
                  {track.get(a.operator_id) && (
                    <p role="status" className="font-medium">
                      {t(locale, "admin.upi.state", {
                        state: t(
                          locale,
                          track.get(a.operator_id)?.allowed_by_admin
                            ? "admin.upi.stateAdmin"
                            : track.get(a.operator_id)?.allowed
                              ? "admin.upi.stateOn"
                              : "admin.upi.stateOff",
                        ),
                        moveIns: track.get(a.operator_id)?.move_ins ?? 0,
                        days: track.get(a.operator_id)?.days_since_verified ?? 0,
                      })}
                    </p>
                  )}
                  <div className="flex flex-col gap-2">
                    <ReasonForm
                      action={bookingUpiAction.bind(null, a.operator_id, true)}
                      locale={locale}
                      label="admin.upi.reason"
                      button="admin.upi.allow"
                      danger={false}
                    />
                    <ReasonForm
                      action={bookingUpiAction.bind(null, a.operator_id, false)}
                      locale={locale}
                      label="admin.upi.reason"
                      button="admin.upi.undo"
                      danger={false}
                    />
                  </div>
                </div>
              </Card>
            </li>
          ))}
        </ul>
      </>,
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
