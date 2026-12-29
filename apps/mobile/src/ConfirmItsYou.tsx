import { errorMessage } from "@nivasgo/i18n";
import { problemCode, type Client } from "@nivasgo/api-client";
import { useCallback, useState, type ReactNode } from "react";
import { Modal, Pressable, View } from "react-native";
import { CodeInput, PasswordInput } from "@/auth-fields";
import { useLocale } from "@/locale";
import { useSession } from "@/session";
import { color, makeStyles, tokens } from "@/theme";
import { Button, Txt } from "@/ui";

type Call<T> = (client: Client) => Promise<T & { error?: unknown }>;
type Pending = {
  retry: () => Promise<unknown>;
  resolve: (r: unknown) => void;
  codeOnly: boolean;
};

/**
 * Step-up re-authentication (docs/adr/0022). `run(call)` makes an authenticated API call; if the API
 * answers 403 `reauth_required`, "Confirm it's you" opens (password, or a code to the account's own
 * mobile) and the call is retried once confirmed. 403 `reauth_code_required` (an account change only a code
 * to the mobile may confirm) opens it with the code only. Resolves with the call's final result, or null if the
 * person closed the dialog (or is logged out).
 */
export function useReauth(): {
  run: <T>(call: Call<T>) => Promise<T | null>;
  modal: ReactNode;
} {
  const session = useSession();
  const [pending, setPending] = useState<Pending | null>(null);

  const run = useCallback(
    async <T,>(call: Call<T>): Promise<T | null> => {
      const first = await session.withAuth(call);
      const error = (first as { error?: unknown } | null)?.error;
      const code = error ? problemCode(error) : null;
      if (!first || (code !== "reauth_required" && code !== "reauth_code_required")) return first;
      return new Promise<T | null>((resolve) =>
        setPending({
          retry: () => session.withAuth(call),
          resolve: (r) => resolve(r as T | null),
          codeOnly: code === "reauth_code_required",
        }),
      );
    },
    [session],
  );

  const modal = (
    <ConfirmItsYou
      visible={!!pending}
      codeOnly={!!pending?.codeOnly}
      onConfirmed={async () => {
        if (!pending) return;
        const r = await pending.retry();
        setPending(null);
        pending.resolve(r);
      }}
      onCancel={() => {
        pending?.resolve(null);
        setPending(null);
      }}
    />
  );
  return { run, modal };
}

function ConfirmItsYou({
  visible,
  codeOnly,
  onConfirmed,
  onCancel,
}: {
  visible: boolean;
  codeOnly: boolean;
  onConfirmed: () => Promise<void>;
  onCancel: () => void;
}) {
  const { locale, tr } = useLocale();
  const s = useS();
  const session = useSession();
  const hasPassword = !!session.user?.has_password && !codeOnly;
  const [codeChosen, setUseCode] = useState(!hasPassword);
  // A code-only step-up always asks for the code, whatever the person used last time.
  const useCode = codeOnly || codeChosen;
  const [password, setPassword] = useState("");
  const [codeSent, setCodeSent] = useState(false);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const reset = () => {
    setPassword("");
    setCode("");
    setCodeSent(false);
    setError(null);
    setUseCode(!hasPassword);
  };

  const sendCode = async () => {
    setBusy(true);
    setError(null);
    const f = await session.sendReauthCode();
    setBusy(false);
    if (f) setError(errorMessage(locale, f.code, f.retryAfter));
    else setCodeSent(true);
  };

  const confirm = async () => {
    setBusy(true);
    setError(null);
    const f = await session.reauth(useCode ? { phoneCode: code } : { password });
    if (f) {
      setBusy(false);
      setError(errorMessage(locale, f.code, f.retryAfter));
      return;
    }
    await onConfirmed();
    setBusy(false);
    reset();
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={() => {
        reset();
        onCancel();
      }}
    >
      <View style={s.backdrop}>
        <View style={s.panel} accessibilityViewIsModal>
          <Txt size="h3" weight="bold" accessibilityRole="header">
            {tr("reauth.title")}
          </Txt>
          <Txt size="small" tone="muted">
            {tr(hasPassword ? "reauth.help" : "reauth.helpCode")}
          </Txt>
          {!useCode && <PasswordInput value={password} onChange={setPassword} />}
          {useCode &&
            (codeSent ? (
              <>
                <Txt size="small" tone="muted">
                  {tr("login.codeSent", { phone: session.user?.phone ?? "" })}
                </Txt>
                <CodeInput value={code} onChange={setCode} />
              </>
            ) : (
              <Button
                kind="secondary"
                label={tr("login.sendOtp")}
                onPress={() => void sendCode()}
                disabled={busy}
              />
            ))}
          {hasPassword && session.mobileLogin && (
            <Pressable
              accessibilityRole="button"
              style={s.link}
              onPress={() => {
                setUseCode(!useCode);
                setError(null);
              }}
            >
              <Txt tone="primary">{tr(useCode ? "password.useCurrent" : "password.useCode")}</Txt>
            </Pressable>
          )}
          {error && (
            <Txt size="small" tone="warn" accessibilityRole="alert">
              {error}
            </Txt>
          )}
          <Button
            label={tr("reauth.confirm")}
            onPress={() => void confirm()}
            disabled={busy || (useCode ? code.length !== 6 : !password)}
          />
          <Button
            kind="secondary"
            label={tr("account.cancel")}
            onPress={() => {
              reset();
              onCancel();
            }}
          />
        </View>
      </View>
    </Modal>
  );
}

const useS = makeStyles((m) => ({
  backdrop: {
    flex: 1,
    justifyContent: "center",
    padding: m.lg,
    backgroundColor: color.scrim,
  },
  panel: {
    gap: m.md,
    padding: m.sp(20),
    borderRadius: tokens.radius.card,
    backgroundColor: color.surface,
  },
  link: { minHeight: tokens.touchTarget, justifyContent: "center" },
}));
