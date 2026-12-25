"use client";

import type { PaymentSettings, UpiIdOut } from "@nivasgo/api-client";
import {
  errorMessage,
  formatDate,
  formatPaise,
  ruleReason,
  t,
  type Locale,
  type MessageKey,
} from "@nivasgo/i18n";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import {
  endUpiOverrideAction,
  holdHoursAction,
  paymentTypeAction,
  rentDayAction,
} from "@/app/owner/payments/upi-actions";
import { AddUpiIdForm } from "@/components/owner/upi/AddUpiIdForm";
import { OnlineChangeCard } from "@/components/owner/upi/OnlineChangeCard";
import { Select } from "@/components/ui/Select";
import { Card, btn, input } from "@/components/owner/ui";

type Property = { id: string; name: string };
type Purpose = "booking_amount" | "rent" | "deposit";

/** Owner Payment settings (design screen 6). The UPI ID shows here and nowhere else in the console. */
export function PaymentSettingsView({
  locale,
  settings,
  properties,
  operatorId,
  phone,
  hasPassword,
  mobileLogin,
}: {
  locale: Locale;
  settings: PaymentSettings;
  properties: Property[];
  operatorId: string;
  phone: string;
  hasPassword: boolean;
  /** MOBILE_LOGIN_ENABLED: an account change is confirmed with a code; off, with an emailed link. */
  mobileLogin: boolean;
}) {
  const router = useRouter();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [adding, setAdding] = useState<{ propertyId: string | null; choose?: boolean } | null>(
    null,
  );
  const [pending, start] = useTransition();
  // The choice shows at once and is saved in the background (the UI offers only valid choices).
  const [rentDay, setRentDayChoice] = useState(settings.rent_day);
  const chooseRentDay = (mode: "move_in_day" | "fixed", fixedDay: number | null) => {
    setRentDayChoice({ mode, fixed_day: fixedDay });
    run(() => rentDayAction(mode, fixedDay, operatorId));
  };
  const run = (fn: () => Promise<{ ok: true } | { ok: false; code: string }>) =>
    start(async () => {
      const r = await fn();
      setMsg(
        r.ok
          ? { ok: true, text: t(locale, "uo.ps.saved") }
          : { ok: false, text: errorMessage(locale, r.code) },
      );
      if (r.ok) router.refresh();
    });

  // One group per scope: the general UPI ID (property null) then each property's own.
  const scopes: (string | null)[] = [
    null,
    ...new Set(settings.upi_ids.flatMap((u) => (u.property_id ? [u.property_id] : []))),
  ];
  // A property's own UPI ID falls back to the general one while its own waits for the check.
  const generalActive = settings.upi_ids.some((u) => !u.property_id && u.status === "active");
  const date = (iso: string) => formatDate(locale, new Date(iso));

  const scopeRows = (scope: string | null) => {
    const rows = settings.upi_ids.filter((u) => (u.property_id ?? null) === scope);
    const active = rows.find((u) => u.status === "active");
    // The newest unfinished change: waiting for the check, or refused (with the reason).
    const latest = rows
      .filter((u) => u.status !== "active")
      .sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
    return { active, latest, name: rows[0]?.property_name ?? null };
  };

  const upiRow = (u: UpiIdOut, extra: React.ReactNode) => (
    <div className="flex flex-col gap-1">
      <b className="break-all tabular-nums">{u.upi_id}</b>
      <span className="text-ink-muted">{u.upi_name}</span>
      {extra}
    </div>
  );

  return (
    <div className="flex flex-col gap-4">
      <Card title={t(locale, "uo.ps.upiCard")} icon="rupee" id="upi-id">
        {scopes.map((scope) => {
          const { active, latest, name } = scopeRows(scope);
          return (
            <div
              key={scope ?? "all"}
              className="flex flex-col gap-2 border-t border-line pt-3 first:border-0 first:pt-0"
            >
              {scope && <b className="type-h3">{name}</b>}
              {active
                ? upiRow(
                    active,
                    <span className="text-small text-ink-muted">
                      {active.checked_at &&
                        `${t(locale, "uo.ps.checkedOn", { date: date(active.checked_at) })} · `}
                      {scope
                        ? t(locale, "uo.ps.forProperty", { property: name ?? "" })
                        : t(locale, "uo.ps.forAll")}
                    </span>,
                  )
                : !latest && <p className="text-ink-muted">{t(locale, "uo.ps.none")}</p>}
              {latest?.status === "waiting_check" && (
                <div
                  role="status"
                  className="flex flex-col gap-1 rounded-card bg-warn-bg p-3 text-warn-text"
                >
                  <b>{t(locale, "uo.ps.waiting")}</b>
                  <span className="break-all">
                    {t(locale, "uo.ps.waitingFor", { id: latest.upi_id, name: latest.upi_name })}
                  </span>
                  <span>
                    {t(
                      locale,
                      active || (scope && generalActive)
                        ? "uo.ps.waitingKeep"
                        : "uo.ps.waitingNone",
                    )}
                  </span>
                </div>
              )}
              {latest?.status === "check_failed" && (
                <div
                  role="alert"
                  className="flex flex-col gap-1 rounded-card bg-danger-bg p-3 text-danger"
                >
                  <b>{t(locale, "uo.ps.failed")}</b>
                  <span className="break-all">{latest.upi_id}</span>
                  {latest.check_note && (
                    <span>{t(locale, "uo.ps.failedReason", { reason: latest.check_note })}</span>
                  )}
                </div>
              )}
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className={btn.secondary}
                  onClick={() => setAdding({ propertyId: scope })}
                >
                  {t(locale, active || latest ? "uo.ps.change" : "uo.ps.add")}
                </button>
                {scope && (
                  <button
                    type="button"
                    className={btn.secondary}
                    disabled={pending}
                    onClick={() => run(() => endUpiOverrideAction(scope, operatorId))}
                  >
                    {t(locale, "uo.ps.endOverride")}
                  </button>
                )}
              </div>
            </div>
          );
        })}
        {properties.length > 0 && (
          <div>
            <button
              type="button"
              className={`${btn.secondary.replace("h-11", "min-h-11")} py-2 text-center`}
              onClick={() => setAdding({ propertyId: null, choose: true })}
            >
              {t(locale, "uo.ps.addOverride")}
            </button>
          </div>
        )}
        {adding && (
          <AddUpiIdForm
            key={`${adding.propertyId}-${adding.choose}`}
            locale={locale}
            operatorId={operatorId}
            phone={phone}
            hasPassword={hasPassword}
            properties={properties}
            propertyId={adding.propertyId}
            chooseProperty={adding.choose}
            activeFor={(pid) =>
              settings.upi_ids.some(
                (u) => u.status === "active" && (!u.property_id || u.property_id === pid),
              )
            }
            onClose={() => setAdding(null)}
          />
        )}
      </Card>

      <Card title={t(locale, "uo.ps.onlineCard")} icon="card" id="online-account">
        <p className="flex items-center gap-2 font-medium">
          {settings.online.available
            ? `${t(locale, "uo.ps.linked")} · ${gatewayName(locale, settings.online.provider)}`
            : t(locale, "uo.ps.notLinked")}
        </p>
        {settings.online_change && (
          <OnlineChangeCard
            locale={locale}
            change={settings.online_change}
            operatorId={operatorId}
            phone={phone}
            hasPassword={hasPassword}
            supportPhone={settings.support_phone}
            mobileLogin={mobileLogin}
          />
        )}
      </Card>

      <Card title={t(locale, "uo.ps.types")} icon="wallet" id="types">
        <ul className="flex flex-col divide-y divide-line">
          {settings.types.map((ty) => {
            const lastUpi = ty.upi_enabled && !ty.online_enabled;
            const lastOnline = ty.online_enabled && !ty.upi_enabled;
            const reason = (m: { offered: boolean; reason: string | null }, on: boolean) =>
              on && !m.offered && m.reason
                ? t(locale, `uo.reason.${m.reason}` as MessageKey)
                : null;
            const upiReason = reason(ty.upi, ty.upi_enabled);
            // NivasGo's own reason replaces the general "stopped by NivasGo" line (design 6).
            const onlineReason =
              ty.online_stops.length > 0 && ty.online.reason === "online_stopped"
                ? null
                : reason(ty.online, ty.online_enabled);
            return (
              <li key={ty.purpose} className="flex flex-col gap-2 py-3">
                <b>{t(locale, `uo.purpose.${ty.purpose}` as MessageKey)}</b>
                <Switch
                  label={t(locale, "uo.ps.byUpi")}
                  on={ty.upi_enabled}
                  disabled={pending || lastUpi}
                  locale={locale}
                  note={upiReason}
                  onToggle={() =>
                    run(() =>
                      paymentTypeAction(
                        ty.purpose as Purpose,
                        !ty.upi_enabled,
                        ty.online_enabled,
                        operatorId,
                      ),
                    )
                  }
                />
                {ty.purpose === "booking_amount" && ty.upi.reason === "upi_new_owner" && (
                  <p className="text-small text-ink-muted">
                    {t(locale, "uo.ps.progress", {
                      moveIns: settings.booking_upi.move_ins,
                      days: settings.booking_upi.days_since_verified ?? 0,
                    })}
                  </p>
                )}
                <Switch
                  label={t(locale, "uo.ps.online")}
                  on={ty.online_enabled}
                  paused={ty.online_paused}
                  disabled={pending || lastOnline || ty.online_paused}
                  locale={locale}
                  note={onlineReason}
                  onToggle={() =>
                    run(() =>
                      paymentTypeAction(
                        ty.purpose as Purpose,
                        ty.upi_enabled,
                        !ty.online_enabled,
                        operatorId,
                      ),
                    )
                  }
                />
                {ty.online_stops.map((st) => (
                  <p key={`${st.city_name}-${st.reason}`} className="text-small text-warn-text">
                    {st.city_name
                      ? t(locale, "uo.ps.stoppedIn", {
                          city: (locale === "te" ? st.city_name_te : st.city_name) ?? "",
                          reason: ruleReason(locale, st.reason_code, st.reason),
                        })
                      : t(locale, "uo.ps.stopped", {
                          reason: ruleReason(locale, st.reason_code, st.reason),
                        })}
                  </p>
                ))}
                {(lastUpi || lastOnline) && (
                  <p className="text-small text-ink-muted">{t(locale, "uo.ps.lastOn")}</p>
                )}
              </li>
            );
          })}
        </ul>
        <p className="text-small text-ink-muted">
          {t(locale, "uo.ps.fee")}{" "}
          {t(locale, "uo.ps.feeExample", {
            fee: formatPaise(settings.online_fee.fee_paise),
            amount: formatPaise(settings.online_fee.amount_paise),
          })}
        </p>
      </Card>

      <Card title={t(locale, "uo.ps.holdTitle")} icon="shield" id="hold">
        <label className="flex flex-col gap-1">
          <span className="sr-only">{t(locale, "uo.ps.holdTitle")}</span>
          <Select
            className={`${input} max-w-60`}
            value={String(settings.booking_hold_hours)}
            disabled={pending}
            onChange={(v) => run(() => holdHoursAction(Number(v), operatorId))}
            locale={locale}
            label={t(locale, "uo.ps.holdTitle")}
            options={holdOptions(settings).map((h) => ({
              value: String(h),
              label: t(locale, "uo.ps.hours", { n: h }),
            }))}
          />
        </label>
        <p className="text-small text-ink-muted">{t(locale, "uo.ps.holdHelp")}</p>
      </Card>

      <Card title={t(locale, "uo.ps.rentDayTitle")} icon="calendar" id="rent-day">
        <fieldset className="flex flex-col gap-2">
          <legend className="sr-only">{t(locale, "uo.ps.rentDayTitle")}</legend>
          {(["move_in_day", "fixed"] as const).map((mode) => (
            <label key={mode} className="flex min-h-11 items-center gap-3">
              <input
                type="radio"
                name="rent-day"
                className="size-5 accent-ink"
                checked={rentDay.mode === mode}
                onChange={() =>
                  chooseRentDay(mode, mode === "fixed" ? (rentDay.fixed_day ?? 1) : null)
                }
              />
              {t(locale, mode === "fixed" ? "uo.ps.rentDayFixed" : "uo.ps.rentDayMoveIn")}
            </label>
          ))}
          {rentDay.mode === "fixed" && (
            <label className="flex flex-col gap-1">
              <span>{t(locale, "uo.ps.rentDayDate")}</span>
              <Select
                className={`${input} max-w-60`}
                value={String(rentDay.fixed_day ?? 1)}
                onChange={(v) => chooseRentDay("fixed", Number(v))}
                locale={locale}
                label={t(locale, "uo.ps.rentDayDate")}
                options={Array.from({ length: 28 }, (_, i) => i + 1).map((d) => ({
                  value: String(d),
                  label: t(locale, "uo.ps.dayOfMonth", { n: d }),
                }))}
              />
            </label>
          )}
        </fieldset>
        <p className="text-small text-ink-muted">
          {t(locale, mobileLogin ? "uo.ps.rentDayHelp" : "uo.ps.rentDayHelp.email")}
        </p>
      </Card>

      {msg && (
        <p role={msg.ok ? "status" : "alert"} className={msg.ok ? "text-available" : "text-danger"}>
          {msg.text}
        </p>
      )}
    </div>
  );
}

function holdOptions(s: PaymentSettings): number[] {
  const set = new Set<number>([s.booking_hold_hours]);
  for (let h = s.hold_hours_min; h <= s.hold_hours_max; h += 6) set.add(h);
  set.add(s.hold_hours_max);
  return [...set].sort((a, b) => a - b);
}

/** A labelled on/off switch with a 44px target; "On" / "Off" are words as well as colour. */
function Switch({
  label,
  on,
  paused = false,
  disabled,
  note,
  onToggle,
  locale,
}: {
  label: string;
  on: boolean;
  /** NivasGo stops this at all the owner's places: locked, and says so instead of On/Off. */
  paused?: boolean;
  disabled: boolean;
  note: string | null;
  onToggle: () => void;
  locale: Locale;
}) {
  return (
    <div className="flex flex-col gap-1">
      <button
        type="button"
        role="switch"
        aria-checked={paused ? false : on}
        disabled={disabled}
        onClick={onToggle}
        // Paused stays full strength: the words are the point (contrast), the lock is the disabled state.
        className={`flex min-h-11 w-full items-center justify-between gap-3 rounded-control bg-surface px-3 text-left ${paused ? "" : "disabled:opacity-60"}`}
      >
        <span>{label}</span>
        {paused ? (
          <span className="font-semibold text-warn-text">{t(locale, "uo.ps.pausedByNivasGo")}</span>
        ) : (
          <span className={`font-semibold ${on ? "text-available" : "text-ink-muted"}`}>
            {t(locale, on ? "uo.ps.on" : "uo.ps.off")}
          </span>
        )}
      </button>
      {note && <span className="px-3 text-small text-warn-text">{note}</span>}
    </div>
  );
}

/** The gateway's brand name for owners; anything else (the dev simulator) reads as "Online payment gateway". */
function gatewayName(locale: Locale, provider: string | null): string {
  return provider === "razorpay" || provider === "cashfree"
    ? t(locale, `uo.gateway.${provider}`)
    : t(locale, "uo.gateway.other");
}
