import type { MessageKey } from "@nivasgo/i18n";
import { useEffect, useState } from "react";
import * as Linking from "expo-linking";
import { Pressable, Text, TextInput, View, type TextInputProps } from "react-native";
import { FieldBox } from "@/Field";
import { useLocale } from "@/locale";
import { color, makeStyles, tokens, TEXT_SCALING, useMetrics, useType } from "@/theme";
import { Txt } from "@/ui";

/**
 * Labelled input (44px+), used by log in, sign up, finish and guest forms. A password field (secureTextEntry)
 * always has a Show / Hide button; `error` is what is missing or wrong, shown under the field.
 */
export function Field({
  label,
  prefix,
  error,
  ...input
}: { label: MessageKey; prefix?: string; error?: MessageKey | null } & TextInputProps) {
  const { locale, tr } = useLocale();
  const s = useS();
  const m = useMetrics();
  const type = useType();
  const secure = input.secureTextEntry === true;
  const [shown, setShown] = useState(false);
  const [focused, setFocused] = useState(false);
  return (
    <View style={{ gap: m.xs }}>
      <FieldBox
        label={tr(label)}
        focused={focused}
        error={!!error}
        disabled={input.editable === false}
        trailing={
          secure ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={tr(shown ? "password.hide" : "password.show")}
              accessibilityState={{ checked: shown }}
              onPress={() => setShown((v) => !v)}
              hitSlop={tokens.layout.grid}
              testID="password-show"
            >
              <Txt size="small" weight="semibold" style={{ color: color["accent-text"] }}>
                {tr(shown ? "password.hide" : "password.show")}
              </Txt>
            </Pressable>
          ) : undefined
        }
      >
        <View style={s.valueRow}>
          {prefix && (
            <Txt size="value" weight="medium">
              {prefix}
            </Txt>
          )}
          <TextInput
            {...TEXT_SCALING}
            placeholderTextColor={color["ink-muted"]}
            accessibilityLabel={tr(label)}
            {...input}
            onFocus={(e) => {
              setFocused(true);
              input.onFocus?.(e);
            }}
            onBlur={(e) => {
              setFocused(false);
              input.onBlur?.(e);
            }}
            secureTextEntry={secure && !shown}
            style={[
              type(locale, "regular", "value"),
              { lineHeight: undefined },
              s.input,
              input.style,
            ]}
          />
        </View>
      </FieldBox>
      {error ? (
        <Txt size="small" tone="danger" accessibilityRole="alert">
          {tr(error)}
        </Txt>
      ) : null}
    </View>
  );
}

export function MobileInput(p: {
  value: string;
  onChange: (v: string) => void;
  editable?: boolean;
  label?: MessageKey;
  error?: MessageKey | null;
}) {
  return (
    <Field
      error={p.error}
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
  error?: MessageKey | null;
}) {
  return (
    <Field
      error={p.error}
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
  const s = useS();
  const m = useMetrics();
  const [focused, setFocused] = useState(false);
  return (
    <View style={{ gap: m.sp(6) }}>
      <Txt size="label">{tr("login.code")}</Txt>
      <View>
        <View style={s.boxes} importantForAccessibility="no-hide-descendants">
          {Array.from({ length: 6 }, (_, i) => (
            <View
              key={i}
              style={[
                s.box,
                { height: m.field + m.xs },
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
      <View style={{ minHeight: tokens.touchTarget, justifyContent: "center" }}>
        <Txt size="small" tone="muted">
          {tr("login.resendIn", { seconds: left })}
        </Txt>
      </View>
    );
  }
  return (
    <Pressable
      style={{ minHeight: tokens.touchTarget, justifyContent: "center" }}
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

const WEB_URL = process.env.EXPO_PUBLIC_WEB_URL ?? "http://localhost:3100";
const [MARK_TERMS, MARK_PRIVACY] = ["\u0001", "\u0002"];

/**
 * Consent as a checkbox (44px target) with the Terms and the Privacy Policy as links to the web pages. The
 * sentence is one translated string with {terms} and {privacy} in it, so the word order follows the language.
 * `error` is shown under it when the box is needed and not ticked.
 */
export function TermsSwitch(p: {
  value: boolean;
  onChange: (v: boolean) => void;
  error?: MessageKey | null;
}) {
  const { locale, tr } = useLocale();
  const s = useS();
  const m = useMetrics();
  const type = useType();
  const sentence = tr("auth.consent", { terms: MARK_TERMS, privacy: MARK_PRIVACY });
  const open = (path: string) => () => void Linking.openURL(`${WEB_URL}${path}`);
  const link = (key: number, text: string, path: string) => (
    <Text
      {...TEXT_SCALING}
      key={key}
      accessibilityRole="link"
      onPress={open(path)}
      style={{ color: color["accent-text"], textDecorationLine: "underline" }}
    >
      {text}
    </Text>
  );
  // Split the sentence at the two markers, whichever comes first in this language.
  const parts = sentence.split(new RegExp(`(${MARK_TERMS}|${MARK_PRIVACY})`));
  return (
    <View style={{ gap: m.xs }}>
      <View style={s.termsRow}>
        <Pressable
          accessibilityRole="checkbox"
          accessibilityState={{ checked: p.value }}
          accessibilityLabel={tr("login.acceptTerms")}
          onPress={() => p.onChange(!p.value)}
          style={s.checkHit}
          testID="terms-checkbox"
        >
          <View
            style={[s.check, p.value && s.checkOn, p.error ? { borderColor: color.danger } : null]}
          >
            {p.value && (
              <Txt size="label" tone="onPrimary">
                ✓
              </Txt>
            )}
          </View>
        </Pressable>
        <Text
          {...TEXT_SCALING}
          style={[type(locale, "regular", "small"), { flex: 1, color: color.ink }]}
        >
          {parts.map((x, i) =>
            x === MARK_TERMS
              ? link(i, tr("auth.termsLink"), "/legal/terms")
              : x === MARK_PRIVACY
                ? link(i, tr("auth.privacyLink"), "/legal/privacy")
                : x,
          )}
        </Text>
      </View>
      {p.error ? (
        <Txt size="small" tone="danger" accessibilityRole="alert">
          {tr(p.error)}
        </Txt>
      ) : null}
    </View>
  );
}

/** "Mobile | Email". */
export function ChannelChoice(p: {
  value: "phone" | "email";
  onChange: (v: "phone" | "email") => void;
}) {
  const { locale, tr } = useLocale();
  const s = useS();
  const type = useType();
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
              type(locale, p.value === c ? "semibold" : "regular"),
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

const useS = makeStyles((m) => ({
  boxes: { flexDirection: "row", gap: m.sm },
  box: {
    flex: 1,
    borderRadius: tokens.radius.field,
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
  valueRow: { flexDirection: "row", alignItems: "center", gap: m.sm },
  input: { flex: 1, color: color.ink, padding: 0, minHeight: m.tx(tokens.layout.grid * 3) },
  termsRow: { flexDirection: "row", alignItems: "center", minHeight: tokens.touchTarget },
  checkHit: {
    minWidth: tokens.touchTarget,
    minHeight: tokens.touchTarget,
    alignItems: "center",
    justifyContent: "center",
  },
  check: {
    width: m.tx(tokens.layout.grid * 3),
    height: m.tx(tokens.layout.grid * 3),
    borderRadius: tokens.radius.control / 4,
    borderWidth: 2,
    borderColor: color["line-input"],
    alignItems: "center",
    justifyContent: "center",
  },
  checkOn: { backgroundColor: color.ink, borderColor: color.ink },
  show: {
    minHeight: tokens.touchTarget,
    minWidth: tokens.touchTarget,
    justifyContent: "center",
    alignItems: "center",
  },
  tabs: { flexDirection: "row", gap: m.sm, marginVertical: m.xs },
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
}));

/** Password (hidden). With `isNew`, a hint about length (never a blocking meter). */
export function PasswordInput(p: {
  value: string;
  onChange: (v: string) => void;
  label?: MessageKey;
  isNew?: boolean;
  error?: MessageKey | null;
  /** The keyboard's Go key does this (log in): the button can sit under the keyboard on a small phone. */
  onSubmit?: () => void;
}) {
  const { tr } = useLocale();
  const m = useMetrics();
  const hint: MessageKey = !p.value
    ? "password.rules"
    : p.value.length < 8
      ? "password.hintShort"
      : p.value.length < 12
        ? "password.hintLonger"
        : "password.hintGood";
  return (
    <View style={{ gap: m.xs }}>
      <Field
        error={p.error}
        label={p.label ?? "password"}
        secureTextEntry
        testID="password-input"
        autoCapitalize="none"
        autoComplete={p.isNew ? "new-password" : "current-password"}
        textContentType={p.isNew ? "newPassword" : "password"}
        maxLength={128}
        value={p.value}
        onChangeText={p.onChange}
        returnKeyType={p.onSubmit ? "go" : undefined}
        onSubmitEditing={p.onSubmit}
      />
      {p.isNew && (
        <Txt size="small" tone="muted">
          {tr(hint)}
        </Txt>
      )}
    </View>
  );
}
