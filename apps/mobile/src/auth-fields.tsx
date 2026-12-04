import type { MessageKey } from "@nivasgo/i18n";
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
      placeholder="98765 43210"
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
      autoComplete="email"
      autoCapitalize="none"
      maxLength={254}
      value={p.value}
      editable={p.editable}
      onChangeText={p.onChange}
    />
  );
}

export function CodeInput(p: { value: string; onChange: (v: string) => void }) {
  return (
    <Field
      label="login.code"
      testID="code-input"
      keyboardType="number-pad"
      autoComplete="sms-otp"
      textContentType="oneTimeCode"
      maxLength={6}
      value={p.value}
      onChangeText={(v) => p.onChange(v.replace(/\D/g, ""))}
      style={{ letterSpacing: 6 }}
    />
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
              { color: p.value === c ? color["ink-hover"] : color["ink-muted"] },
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
    borderWidth: 1,
    borderColor: color["line-input"],
  },
  tabSelected: { backgroundColor: color["surface-subtle"], borderColor: color.ink },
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
