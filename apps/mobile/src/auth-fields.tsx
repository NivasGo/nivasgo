import type { MessageKey } from "@nivasgo/i18n";
import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Switch, TextInput, View, type TextInputProps } from "react-native";
import { useLocale } from "@/locale";
import { color, font, tokens, TEXT_SCALING } from "@/theme";
import { Txt } from "@/ui";

/** Labelled input (44px+), used by log in, sign up, finish and guest forms. */
export function Field({
  label,
  prefix,
  ...input
}: { label: MessageKey; prefix?: string } & TextInputProps) {
  const { locale, tr } = useLocale();
  return (
    <View style={{ gap: 4 }}>
      <Txt size="small" tone="muted">
        {tr(label)}
      </Txt>
      <View style={[s.inputRow, input.editable === false && { opacity: 0.7 }]}>
        {prefix && <Txt weight="medium">{prefix}</Txt>}
        <TextInput
          {...TEXT_SCALING}
          placeholderTextColor={color["ink-muted"]}
          accessibilityLabel={tr(label)}
          {...input}
          style={[font(locale, "regular", "body"), s.input, input.style]}
        />
      </View>
    </View>
  );
}

export function MobileInput(p: {
  value: string;
  onChange: (v: string) => void;
  editable?: boolean;
  label?: MessageKey;
}) {
  return (
    <Field
      label={p.label ?? "login.phone"}
      prefix="+91"
      testID="mobile-input"
      keyboardType="phone-pad"
      autoComplete="tel"
      maxLength={10}
      value={p.value}
      editable={p.editable}
      onChangeText={(v) => p.onChange(v.replace(/\D/g, ""))}
      placeholder="90004 43210"
    />
  );
}

export function EmailInput(p: {
  value: string;
  onChange: (v: string) => void;
  label?: MessageKey;
  editable?: boolean;
}) {
  return (
    <Field
      label={p.label ?? "auth.emailLabel"}
      keyboardType="email-address"
      testID="email-input"
      autoComplete="email"
      autoCapitalize="none"
      maxLength={254}
      value={p.value}
      editable={p.editable}
      onChangeText={p.onChange}
    />
  );
}

/**
 * The 6-digit code as six boxes. One real (nearly transparent) input covers the boxes, so SMS autofill,
 * paste and screen readers work as for any input.
 */
export function CodeInput(p: { value: string; onChange: (v: string) => void }) {
  const { tr } = useLocale();
  const [focused, setFocused] = useState(false);
  return (
    <View style={{ gap: 6 }}>
      <Txt size="label">{tr("login.code")}</Txt>
      <View>
        <View style={s.boxes} importantForAccessibility="no-hide-descendants">
          {Array.from({ length: 6 }, (_, i) => (
            <View
              key={i}
              style={[
                s.box,
                focused &&
                  i === Math.min(p.value.length, 5) && { borderColor: color.ink, borderWidth: 2 },
              ]}
            >
              <Txt size="h3">{p.value[i] ?? ""}</Txt>
            </View>
          ))}
        </View>
        <TextInput
          {...TEXT_SCALING}
          accessibilityLabel={tr("login.code")}
          testID="code-input"
          autoFocus
          keyboardType="number-pad"
          autoComplete="sms-otp"
          textContentType="oneTimeCode"
          maxLength={6}
          value={p.value}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onChangeText={(v) => p.onChange(v.replace(/\D/g, "").slice(0, 6))}
          caretHidden
          style={s.codeOverlay}
        />
      </View>
    </View>
  );
}

/** "Send a new code in 27s", then a button (30 seconds after each send). */
export function ResendCode(p: { sentAt: number; onResend: () => void; disabled?: boolean }) {
  const { tr } = useLocale();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [p.sentAt]);
  const left = Math.max(0, 30 - Math.floor((now - p.sentAt) / 1000));
  if (left > 0) {
    return (
      <View style={{ minHeight: 44, justifyContent: "center" }}>
        <Txt size="small" tone="muted">
          {tr("login.resendIn", { seconds: left })}
        </Txt>
      </View>
    );
  }
  return (
    <Pressable
      style={{ minHeight: 44, justifyContent: "center" }}
      onPress={p.onResend}
      disabled={p.disabled}
      accessibilityRole="button"
    >
      <Txt size="small" weight="semibold">
        {tr("login.resend")}
      </Txt>
    </Pressable>
  );
}

export function TermsSwitch(p: { value: boolean; onChange: (v: boolean) => void }) {
  const { tr } = useLocale();
  return (
    <View style={s.termsRow}>
      <Switch
        value={p.value}
        onValueChange={p.onChange}
        trackColor={{ true: color.ink }}
        accessibilityLabel={tr("login.acceptTerms")}
      />
      <Txt size="small" style={{ flex: 1 }}>
        {tr("login.acceptTerms")}
      </Txt>
    </View>
  );
}

/** "Mobile | Email". */
export function ChannelChoice(p: {
  value: "phone" | "email";
  onChange: (v: "phone" | "email") => void;
}) {
  const { locale, tr } = useLocale();
  return (
    <View style={s.tabs} accessibilityRole="radiogroup" accessibilityLabel={tr("auth.via")}>
      {(["phone", "email"] as const).map((c) => (
        <Pressable
          key={c}
          accessibilityRole="radio"
          accessibilityState={{ selected: p.value === c }}
          onPress={() => p.onChange(c)}
          style={[s.tab, p.value === c && s.tabSelected]}
        >
          <Txt
            style={[
              font(locale, p.value === c ? "semibold" : "regular"),
              { color: p.value === c ? color.surface : color.ink },
            ]}
          >
            {tr(c === "phone" ? "auth.mobile" : "auth.email")}
          </Txt>
        </Pressable>
      ))}
    </View>
  );
}

export const s = StyleSheet.create({
  boxes: { flexDirection: "row", gap: 8 },
  box: {
    flex: 1,
    height: 56,
    borderRadius: tokens.radius.control,
    borderWidth: 1,
    borderColor: color["line-input"],
    backgroundColor: color.surface,
    alignItems: "center",
    justifyContent: "center",
  },
  codeOverlay: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    opacity: 0.02,
    color: color.surface,
  },
  inputRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: tokens.touchTarget,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: color["line-input"],
    borderRadius: tokens.radius.control,
  },
  input: { flex: 1, color: color.ink, minHeight: tokens.touchTarget },
  termsRow: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: tokens.touchTarget },
  tabs: { flexDirection: "row", gap: 8, marginVertical: 4 },
  tab: {
    flex: 1,
    minHeight: tokens.touchTarget,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: tokens.radius.control,
    backgroundColor: color["surface-subtle"],
  },
  // Selected: ink fill with white text (docs/design/README.md: selected ink, others surface-subtle).
  tabSelected: { backgroundColor: color.ink },
});

/** Password (hidden). With `isNew`, a hint about length (never a blocking meter). */
export function PasswordInput(p: {
  value: string;
  onChange: (v: string) => void;
  label?: MessageKey;
  isNew?: boolean;
}) {
  const { tr } = useLocale();
  const hint: MessageKey = !p.value
    ? "password.rules"
    : p.value.length < 8
      ? "password.hintShort"
      : p.value.length < 12
        ? "password.hintLonger"
        : "password.hintGood";
  return (
    <View style={{ gap: 4 }}>
      <Field
        label={p.label ?? "password"}
        secureTextEntry
        testID="password-input"
        autoCapitalize="none"
        autoComplete={p.isNew ? "new-password" : "current-password"}
        textContentType={p.isNew ? "newPassword" : "password"}
        maxLength={128}
        value={p.value}
        onChangeText={p.onChange}
      />
      {p.isNew && (
        <Txt size="small" tone="muted">
          {tr(hint)}
        </Txt>
      )}
    </View>
  );
}
