"use client";

import { errorMessage, t, type Locale, type MessageKey } from "@nivasgo/i18n";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { ownerOp, type OwnerOp } from "@/app/owner/actions";
import { btn } from "@/components/owner/ui";

/** A button that runs one owner action, shows success or the error in the user's language. */
export function OpButton({
  op,
  label,
  locale,
  kind = "primary",
  confirm,
  done,
  missingKeys,
}: {
  op: OwnerOp;
  label: string;
  locale: Locale;
  kind?: "primary" | "secondary" | "danger";
  confirm?: string;
  done?: string;
  missingKeys?: Record<string, MessageKey>;
}) {
  const router = useRouter();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  return (
    <span className="inline-flex flex-col gap-1">
      <button
        type="button"
        disabled={pending}
        className={btn[kind]}
        onClick={() => {
          if (confirm && !window.confirm(confirm)) return;
          start(async () => {
            const r = await ownerOp(op);
            if (r.ok) {
              setMsg(done ? { ok: true, text: done } : null);
              router.refresh();
            } else {
              const missing = missingKeys?.[r.code];
              setMsg({
                ok: false,
                text: missing ? t(locale, missing) : errorMessage(locale, r.code),
              });
            }
          });
        }}
      >
        {label}
      </button>
      {msg && (
        <span
          role={msg.ok ? "status" : "alert"}
          className={`text-caption ${msg.ok ? "text-available" : "text-danger"}`}
        >
          {msg.text}
        </span>
      )}
    </span>
  );
}
