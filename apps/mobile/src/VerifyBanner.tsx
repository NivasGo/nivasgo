import { errorMessage } from "@nivasgo/i18n";
import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { useLocale } from "@/locale";
import { useSession } from "@/session";
import { color, tokens } from "@/theme";
import { Txt } from "@/ui";

/** "Resend link": a new verify link to the signed-in account's email (docs/adr/0036 §5). */
export function ResendLink() {
  const { locale, tr } = useLocale();
  const { resendVerifyLink } = useSession();
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const resend = async () => {
    setBusy(true);
    const r = await resendVerifyLink();
    setBusy(false);
    setNote(r ? errorMessage(locale, r.code, r.retryAfter) : tr("verify.resent"));
  };
  return (
    <View style={s.resend}>
      <Pressable
        onPress={resend}
        disabled={busy}
        accessibilityRole="button"
        style={s.link}
        testID="verify-resend"
      >
        <Txt weight="semibold" tone="primary">
          {tr("verify.resend")}
        </Txt>
      </Pressable>
      {note && (
        <Txt size="small" tone="muted" accessibilityRole="alert">
          {note}
        </Txt>
      )}
    </View>
  );
}

/** Signed in with an email that isn't verified yet: what waits on it, and Resend link. */
export function VerifyEmailBanner({ owner = false }: { owner?: boolean }) {
  const { tr } = useLocale();
  const { user } = useSession();
  if (!user?.email || user.email_verified) return null;
  return (
    <View style={s.banner} testID="verify-email-banner">
      <Txt weight="bold">{tr("verify.title")}</Txt>
      <Txt size="small">
        {tr(owner ? "verify.textOwner" : "verify.text", { email: user.email })}
      </Txt>
      <ResendLink />
    </View>
  );
}

const s = StyleSheet.create({
  banner: {
    backgroundColor: color["warn-bg"],
    borderRadius: tokens.radius.card,
    padding: 16,
    gap: 6,
  },
  resend: { gap: 4 },
  link: { minHeight: 44, justifyContent: "center", alignSelf: "flex-start" },
});
