import {
  gatewayRuleApplies,
  getBookingUpi,
  getPaymentAccount,
  type AccountChange,
  type GatewayRuleApplies,
  type OperatorAccount,
  type TrackRecord,
} from "@nivasgo/api-client";
import {
  errorMessage,
  formatDayMonth,
  ruleReason,
  t,
  type Locale,
  type MessageKey,
} from "@nivasgo/i18n";
import {
  approveAccountChangeAction,
  bookingUpiAction,
  cancelAccountChangeAction,
  setAccountAction,
} from "@/app/actions";
import { Card, ReasonForm, StatusPill, btn, input } from "@/components/ui";

type Client = Parameters<typeof getPaymentAccount>[0]["client"];

const TONE = { active: "available", pending: "pending", suspended: "issue" } as const;

/**
 * Owner payment setup (design 9, approved in PR 209): per owner's business, the online payment account their payments
 * settle to and booking amounts by UPI. A new account or bank waits for the owner's code or a second admin; the
 * current account stays until then (the API enforces it; this shows the waiting change with Approve / Cancel).
 */
export async function OwnerSetup({
  locale,
  client,
  accounts,
  changeError,
}: {
  locale: Locale;
  client: Client;
  accounts: OperatorAccount[];
  changeError: { id: string; code: string } | null;
}) {
  const details = new Map(
    await Promise.all(
      accounts.map(
        async (a) =>
          [
            a.operator_id,
            {
              upi: (await getBookingUpi({ client, path: { operator_id: a.operator_id } })).data,
              applies: (await gatewayRuleApplies({ client, query: { operator_id: a.operator_id } }))
                .data,
              change: a.change_waiting
                ? (await getPaymentAccount({ client, path: { operator_id: a.operator_id } })).data
                    ?.waiting_change
                : null,
            },
          ] as const,
      ),
    ),
  );
  return (
    <ul className="flex flex-col gap-6">
      {accounts.map((a) => {
        const d = details.get(a.operator_id);
        return (
          <li key={a.operator_id} className="flex flex-col gap-3">
            <h2 className="type-h3">
              {a.operator}{" "}
              <span className="font-normal text-ink-muted">
                · {t(locale, "admin.fin.properties", { n: a.properties })}
              </span>
            </h2>
            <div className="grid gap-3 xl:grid-cols-2">
              <AccountCard
                locale={locale}
                a={a}
                change={d?.change ?? null}
                error={d?.change && changeError?.id === d.change.id ? changeError.code : null}
              />
              <UpiCard locale={locale} operatorId={a.operator_id} upi={d?.upi} />
              {d?.applies && <AppliesCard locale={locale} applies={d.applies} />}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function Line({ k, v }: { k: string; v: string }) {
  return (
    <p>
      <span className="text-ink-muted">{k}:</span> <b>{v}</b>
    </p>
  );
}

function AccountCard({
  locale,
  a,
  change,
  error,
}: {
  locale: Locale;
  a: OperatorAccount;
  change: AccountChange | null;
  error: string | null;
}) {
  const bank = (last4: string | null | undefined) => (last4 ? `•• ${last4}` : "—");
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">{t(locale, "admin.op.acct")}</h3>
        {a.status ? (
          <StatusPill tone={TONE[a.status]}>
            {t(locale, `admin.fin.acct.${a.status}` as MessageKey)}
          </StatusPill>
        ) : (
          <StatusPill tone="neutral">{t(locale, "admin.fin.noAccount")}</StatusPill>
        )}
      </div>
      {a.status && (
        <>
          <Line k={t(locale, "admin.op.provider")} v={providerName(a.provider)} />
          <Line k={t(locale, "admin.op.linked")} v={a.provider_account_id ?? "—"} />
          <Line k={t(locale, "admin.op.bank")} v={bank(a.bank_last4)} />
          {a.updated_at && (
            <p className="text-small text-ink-muted">
              {t(locale, "admin.op.updated", {
                date: formatDayMonth(locale, a.updated_at.slice(0, 10)),
              })}
            </p>
          )}
        </>
      )}
      <p className="text-small text-ink-muted">{t(locale, "admin.op.acctHelp")}</p>
      {change ? (
        <>
          <div
            role="status"
            className="flex flex-col gap-1 rounded-card bg-warn-bg p-3 text-warn-text"
          >
            <b>{t(locale, "admin.op.pendTitle")}</b>
            <span>
              {t(locale, "admin.op.pendNew", {
                provider: providerName(change.provider),
                acc: change.provider_account_id,
                bank: bank(change.bank_last4),
              })}
            </span>
            <span>
              {t(locale, "admin.op.pendWho", {
                who: change.requested_by_name ?? t(locale, "admin.op.anAdmin"),
                date: formatDayMonth(locale, change.requested_at.slice(0, 10)),
              })}
            </span>
            <span>{t(locale, "admin.op.pendHow")}</span>
          </div>
          <div className="flex flex-wrap gap-2">
            <form action={approveAccountChangeAction.bind(null, change.id)}>
              <button type="submit" className={btn.primary}>
                {t(locale, "admin.op.approve")}
              </button>
            </form>
            <form action={cancelAccountChangeAction.bind(null, change.id)}>
              <button type="submit" className={btn.secondary}>
                {t(locale, "admin.op.cancelChange")}
              </button>
            </form>
          </div>
          {error && (
            <p role="alert" className="font-semibold text-danger">
              {errorMessage(locale, error)}
            </p>
          )}
          <p className="text-small text-ink-muted">
            {t(locale, "admin.op.approveHelp", {
              who: change.requested_by_name ?? t(locale, "admin.op.anAdmin"),
            })}
          </p>
        </>
      ) : (
        <details className="flex flex-col gap-2">
          <summary
            className={`${btn.secondary} inline-flex cursor-pointer items-center self-start`}
          >
            {t(locale, a.status ? "admin.op.change" : "admin.op.link")}
          </summary>
          <p className="pt-2 text-small text-ink-muted">{t(locale, "admin.op.changeHelp")}</p>
          <form
            action={setAccountAction.bind(null, a.operator_id)}
            className="flex flex-wrap gap-2 pt-2"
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
        </details>
      )}
    </Card>
  );
}

/** Booking amounts by UPI for a new owner (ADR 0034): allow early, with a reason; audit-logged. */
function UpiCard({
  locale,
  operatorId,
  upi,
}: {
  locale: Locale;
  operatorId: string;
  upi: TrackRecord | undefined;
}) {
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">{t(locale, "admin.upi.early")}</h3>
        {upi && (
          <StatusPill tone={upi.allowed ? "available" : "pending"}>
            {t(
              locale,
              upi.allowed_by_admin
                ? "admin.upi.stateAdmin"
                : upi.allowed
                  ? "admin.upi.stateOn"
                  : "admin.upi.stateOff",
            )}
          </StatusPill>
        )}
      </div>
      <p className="text-small text-ink-muted">{t(locale, "admin.upi.earlyHelp")}</p>
      {upi && (
        <p>
          {t(locale, "admin.op.track", {
            moveIns: upi.move_ins,
            days: upi.days_since_verified ?? 0,
          })}
        </p>
      )}
      {/* Not stretched to the card's height next to the account card. */}
      <div className="flex flex-col gap-2">
        <ReasonForm
          action={bookingUpiAction.bind(null, operatorId, true)}
          locale={locale}
          label="admin.upi.reason"
          button="admin.upi.allow"
          danger={false}
        />
        <ReasonForm
          action={bookingUpiAction.bind(null, operatorId, false)}
          locale={locale}
          label="admin.upi.reason"
          button="admin.upi.undo"
          danger={false}
        />
      </div>
    </Card>
  );
}

/** What the online payment rules decide for this owner, per payment type (design 9; set under the controls). */
function AppliesCard({ locale, applies }: { locale: Locale; applies: GatewayRuleApplies }) {
  const many = new Set(applies.items.map((i) => i.city_slug)).size > 1;
  return (
    <Card>
      <h3 className="font-semibold">{t(locale, "admin.op.applies")}</h3>
      <ul className="flex flex-col gap-2" data-testid="owner-applies">
        {applies.items.map((i) => (
          <li
            key={`${i.purpose}-${i.city_slug}`}
            className="flex items-start justify-between gap-2"
          >
            <span>
              {t(locale, `admin.fin.purpose.${i.purpose}` as MessageKey)}
              {many && ` · ${(locale === "te" ? i.city_name_te : i.city_name) ?? ""}`}
              {i.rule && !i.online_allowed && (
                <span className="text-small text-ink-muted">
                  {" "}
                  ·{" "}
                  {t(locale, "admin.op.appliesReason", {
                    reason: ruleReason(locale, i.rule.reason_code, i.rule.reason),
                  })}
                </span>
              )}
            </span>
            <StatusPill tone={i.online_allowed ? "available" : "issue"}>
              {t(locale, i.online_allowed ? "admin.ctl.allowed" : "admin.ctl.stopped")}
            </StatusPill>
          </li>
        ))}
      </ul>
      {applies.online_paused && <p className="text-danger">{t(locale, "admin.ctl.paused")}</p>}
      <p className="text-small text-ink-muted">
        {t(locale, "admin.op.appliesHelp")}{" "}
        <a href="/finance?view=controls">{t(locale, "admin.ctl.title")}</a>
      </p>
    </Card>
  );
}

function providerName(p: string | null | undefined): string {
  return p === "cashfree" ? "Cashfree" : p === "razorpay" ? "Razorpay" : (p ?? "—");
}
