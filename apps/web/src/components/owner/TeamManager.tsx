"use client";

import type { RoleGrant, TeamInvite } from "@nivasgo/api-client";
import { errorMessage, formatDayMonth, t, type Locale, type MessageKey } from "@nivasgo/i18n";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { ownerOp } from "@/app/owner/actions";
import { makeTeamInvite, stopTeamInvite } from "@/app/owner/invite-actions";
import { InviteSheet, type OpenInvite } from "@/components/owner/InviteSheet";
import { PlanLimitRefusal, planLimitKey } from "@/components/owner/PlanLimit";
import { Alert, Card, PrefixedInput, btn, input } from "@/components/owner/ui";

/** Wardens and staff logins for one operator (docs/design/screens/owner/Team.dc.html), on Staff & logins. Owner
 *  only. A new warden or staff member is added by name + mobile and joins with a one-time invite link (docs/adr/0036
 *  §7): they show as Invited until they accept. */
export function TeamManager({
  locale,
  operatorId,
  grants,
  invites,
  property,
  myUserId,
}: {
  locale: Locale;
  operatorId: string;
  grants: RoleGrant[];
  invites: TeamInvite[];
  property: string;
  myUserId: string;
}) {
  const tr = (k: MessageKey, v?: Record<string, string | number>) => t(locale, k, v);
  const router = useRouter();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [open, setOpen] = useState<(OpenInvite & { id: string }) | null>(null);
  const [role, setRole] = useState<"warden" | "staff">("warden");
  const [removing, setRemoving] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  // Beyond the plan's warden and staff limit (docs/adr/0031 §11): the reason and "See plans", by the form.
  const [refused, setRefused] = useState<{ code: string; counts?: Record<string, number> } | null>(
    null,
  );
  const [pending, start] = useTransition();
  const digits = phone.replace(/\D/g, "").replace(/^91(?=\d{10}$)/, "");
  const phoneOk = /^[6-9]\d{9}$/.test(digits);
  const rank = { owner: 0, warden: 1, staff: 2 } as Record<string, number>;
  const team = grants
    .filter((g) => g.operator_id === operatorId)
    .sort((a, b) => (rank[a.role] ?? 9) - (rank[b.role] ?? 9));

  return (
    <div className="flex flex-col gap-4 xl:flex-row xl:items-start">
      <Card title={tr("staff.logins")}>
        <p className="text-small text-ink-muted">{tr("staff.loginsHelp")}</p>
        {msg && <Alert tone={msg.ok ? "ok" : "error"}>{msg.text}</Alert>}
        <ul className="flex flex-col divide-y divide-line">
          {team.map((g) => (
            <li key={g.id} className="flex flex-col gap-2 py-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  <b>{g.name ?? tr("oc.team.noName")}</b>{" "}
                  {g.user_id === myUserId && tr("oc.team.you")}
                  <span className="block text-small text-ink-muted">
                    {tr(`role.${g.role}` as MessageKey)}
                    {g.phone_last4
                      ? ` · ${tr("oc.team.phoneEnds", { digits: g.phone_last4 })}`
                      : ""}
                  </span>
                </span>
                {g.role !== "owner" && removing !== g.id && (
                  <button
                    type="button"
                    className={btn.secondary}
                    onClick={() => {
                      setRemoving(g.id);
                      setReason("");
                    }}
                  >
                    {tr("oc.team.remove")}
                  </button>
                )}
              </div>
              {removing === g.id && (
                <form
                  className="flex flex-wrap items-end gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    start(async () => {
                      const r = await ownerOp({
                        op: "revoke",
                        grantId: g.id,
                        reason: reason.trim(),
                      });
                      setMsg(
                        r.ok
                          ? { ok: true, text: tr("oc.team.removed") }
                          : { ok: false, text: errorMessage(locale, r.code) },
                      );
                      setRemoving(null);
                      router.refresh();
                    });
                  }}
                >
                  <label className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className="font-medium">{tr("oc.team.reason")}</span>
                    <input
                      value={reason}
                      required
                      minLength={5}
                      maxLength={200}
                      onChange={(e) => setReason(e.target.value)}
                      className={input}
                    />
                  </label>
                  <button
                    type="submit"
                    disabled={pending || reason.trim().length < 5}
                    className={btn.danger}
                  >
                    {tr("oc.team.remove")}
                  </button>
                  <button type="button" className={btn.secondary} onClick={() => setRemoving(null)}>
                    {tr("action.cancel")}
                  </button>
                </form>
              )}
            </li>
          ))}
        </ul>
        {invites.length > 0 && (
          <div className="flex flex-col gap-1" data-testid="team-invites">
            <b>{tr("invite.team.waiting")}</b>
            <ul className="flex flex-col divide-y divide-line">
              {invites.map((i) => (
                <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span>
                    <b>{i.name}</b>
                    <span className="block text-small text-ink-muted">
                      {tr(`role.${i.role}`)} · {tr("oc.team.phoneEnds", { digits: i.phone_last4 })}
                    </span>
                    <span
                      className={`block text-small ${i.status === "expired" ? "text-warn-text" : "text-ink-muted"}`}
                    >
                      {i.status === "expired"
                        ? tr("invite.expired")
                        : tr("invite.invited", { date: formatDayMonth(locale, i.expires_at) })}
                    </span>
                  </span>
                  <button
                    type="button"
                    disabled={pending}
                    className={btn.secondary}
                    onClick={() =>
                      start(async () => {
                        const r = await stopTeamInvite(operatorId, i.id);
                        setMsg(
                          r.ok
                            ? { ok: true, text: tr("invite.revoked") }
                            : { ok: false, text: errorMessage(locale, r.code) },
                        );
                        router.refresh();
                      })
                    }
                  >
                    {tr("invite.revoke")}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </Card>
      <Card title={tr("oc.team.add")}>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!phoneOk || !name.trim()) return;
            start(async () => {
              setMsg(null);
              setRefused(null);
              const r = await makeTeamInvite(operatorId, {
                name: name.trim(),
                phone: `+91${digits}`,
                role,
              });
              if (r.ok) {
                setOpen({
                  kind: "team",
                  name: r.data.invite.name,
                  property,
                  role,
                  id: r.data.invite.id,
                  url: r.data.url,
                  expiresAt: r.data.expiresAt,
                });
                setName("");
                setPhone("");
                router.refresh();
              } else if (planLimitKey(r.code)) setRefused({ code: r.code, counts: r.counts });
              else setMsg({ ok: false, text: errorMessage(locale, r.code) });
            });
          }}
        >
          <p className="text-small text-ink-muted">{tr("invite.team.help")}</p>
          <label className="flex flex-col gap-1">
            <span className="font-medium">{tr("invite.team.name")}</span>
            <input
              value={name}
              maxLength={80}
              autoComplete="off"
              onChange={(e) => setName(e.target.value)}
              className={input}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-medium">{tr("login.phone")}</span>
            <PrefixedInput
              prefix="+91"
              inputMode="tel"
              autoComplete="off"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              aria-invalid={phone !== "" && !phoneOk}
            />
          </label>
          <fieldset className="flex flex-col gap-1">
            <legend className="font-medium">{tr("oc.team.role")}</legend>
            {(["warden", "staff"] as const).map((r) => (
              <label key={r} className="flex min-h-11 items-start gap-2 py-1">
                <input
                  type="radio"
                  name="role"
                  className="mt-1 size-5 accent-ink"
                  checked={role === r}
                  onChange={() => setRole(r)}
                />
                <span>
                  <b>{tr(`role.${r}`)}</b>
                  <span className="block text-small text-ink-muted">{tr(`oc.team.help.${r}`)}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <button
            type="submit"
            disabled={pending || !phoneOk || !name.trim()}
            className={`${btn.primary} self-start`}
            data-testid="team-invite"
          >
            {tr("invite.action")}
          </button>
          {refused && (
            <PlanLimitRefusal locale={locale} code={refused.code} counts={refused.counts} isOwner />
          )}
        </form>
      </Card>
      {open && (
        <InviteSheet
          invite={open}
          locale={locale}
          onRevoke={async () => {
            const r = await stopTeamInvite(operatorId, open.id);
            router.refresh();
            return r.ok;
          }}
          onClose={() => setOpen(null)}
        />
      )}
    </div>
  );
}
