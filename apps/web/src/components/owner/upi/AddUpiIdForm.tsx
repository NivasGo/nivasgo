"use client";

import { errorMessage, t, type Locale } from "@nivasgo/i18n";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { addUpiIdAction } from "@/app/owner/payments/upi-actions";
import { useReauth } from "@/components/auth/ConfirmItsYou";
import { btn, input } from "@/components/owner/ui";

type Property = { id: string; name: string };

/**
 * Add or change a UPI ID (design screen 7): UPI ID + UPI name, then "Confirm it's you" (the code the console asks for
 * elsewhere, via `useReauth`), then "Waiting for NivasGo to check". `propertyId` null is the UPI ID for all
 * properties; a property is its own UPI ID (it wins over the general one).
 */
export function AddUpiIdForm({
  locale,
  operatorId,
  phone,
  hasPassword,
  properties,
  propertyId,
  chooseProperty,
  activeFor,
  onClose,
}: {
  locale: Locale;
  operatorId: string;
  phone: string;
  hasPassword: boolean;
  properties: Property[];
  propertyId: string | null;
  /** Let the owner pick the property (the "different UPI ID for one property" entry). */
  chooseProperty?: boolean;
  /** A checked UPI ID is in use now for this target (a property, or null for the general one): people keep paying
   * it while NivasGo checks the new one. */
  activeFor: (propertyId: string | null) => boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const [upiId, setUpiId] = useState("");
  const [upiName, setUpiName] = useState("");
  const [property, setProperty] = useState<string | null>(propertyId ?? properties[0]?.id ?? null);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [pending, start] = useTransition();
  const reauth = useReauth({ locale, phone, hasPassword });
  const id = useId();
  const target = chooseProperty ? property : propertyId;
  const propertyName = properties.find((p) => p.id === target)?.name;
  const hasActive = activeFor(target);
  const valid = upiId.includes("@") && upiName.trim().length >= 2;

  const submit = () =>
    start(async () => {
      setError(null);
      const r = await reauth.run(() => addUpiIdAction(target, upiId, upiName, operatorId));
      if (!r) return; // closed "Confirm it's you"
      if (!r.ok) return setError(errorMessage(locale, r.code));
      setSent(true);
      router.refresh();
    });

  const steps = ["uo.add.s1", "uo.add.s2", "uo.add.s3"] as const;
  return (
    <section
      aria-label={t(locale, "uo.add.title")}
      className="flex flex-col gap-3 rounded-card bg-surface p-4"
    >
      <h3 className="type-h3">
        {propertyName && target
          ? t(locale, "uo.add.titleFor", { property: propertyName })
          : t(locale, "uo.add.title")}
      </h3>
      <p className="text-small text-ink-muted">{t(locale, "uo.add.step", { n: sent ? 3 : 1 })}</p>
      <ol className="flex flex-wrap gap-2 text-small" aria-hidden>
        {steps.map((k, i) => (
          <li
            key={k}
            className={`rounded-chip px-3 py-1 ${
              i === (sent ? 2 : 0) ? "bg-accent-tint font-semibold text-ink" : "text-ink-muted"
            }`}
          >
            {i + 1} · {t(locale, k)}
          </li>
        ))}
      </ol>
      {sent ? (
        <div
          role="status"
          className="flex flex-col gap-1 rounded-card bg-warn-bg p-3 text-warn-text"
        >
          <b>{t(locale, "uo.add.waitTitle")}</b>
          <span>{t(locale, "uo.add.waitText", { name: upiName.trim() })}</span>
          <span>{t(locale, hasActive ? "uo.ps.waitingKeep" : "uo.ps.waitingNone")}</span>
          <span className="pt-2">
            <button type="button" className={btn.secondary} onClick={onClose}>
              {t(locale, "uo.add.cancel")}
            </button>
          </span>
        </div>
      ) : (
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (valid) submit();
          }}
        >
          {chooseProperty && (
            <label className="flex flex-col gap-1" htmlFor={`${id}-p`}>
              <span className="text-small text-ink-muted">{t(locale, "uo.add.for")}</span>
              <select
                id={`${id}-p`}
                className={input}
                value={property ?? ""}
                onChange={(e) => setProperty(e.target.value)}
              >
                {properties.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="flex flex-col gap-1" htmlFor={`${id}-id`}>
            <span className="text-small text-ink-muted">{t(locale, "uo.add.id")}</span>
            <input
              id={`${id}-id`}
              className={input}
              value={upiId}
              autoComplete="off"
              autoCapitalize="none"
              inputMode="email"
              placeholder="name@bank"
              onChange={(e) => setUpiId(e.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1" htmlFor={`${id}-n`}>
            <span className="text-small text-ink-muted">{t(locale, "uo.add.name")}</span>
            <input
              id={`${id}-n`}
              className={input}
              value={upiName}
              autoComplete="off"
              maxLength={100}
              onChange={(e) => setUpiName(e.target.value)}
            />
            <span className="text-small text-ink-muted">{t(locale, "uo.add.nameHelp")}</span>
          </label>
          <p className="text-small text-ink-muted">{t(locale, "uo.add.next")}</p>
          {error && (
            <p role="alert" className="text-danger">
              {error}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="submit" className={btn.primary} disabled={pending || !valid}>
              {t(locale, "uo.add.continue")}
            </button>
            <button type="button" className={btn.secondary} onClick={onClose}>
              {t(locale, "uo.add.cancel")}
            </button>
          </div>
        </form>
      )}
      {reauth.dialog}
    </section>
  );
}
