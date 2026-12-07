import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { color, tokens } from "@/theme";
import { Txt } from "@/ui";

/** One toast: a sentence and, for a while, an action (Undo). */
export type ToastMessage = {
  text: string;
  action?: { label: string; run: () => void | Promise<void> };
  /** How long it stays (ms); with an action, the action's window. */
  ms?: number;
};

/** How long Undo is offered after an Accept (Srini, 2026-12-07; the server allows 60 s: app/requests.py). */
export const UNDO_MS = 10_000;

const ToastContext = createContext<(m: ToastMessage | null) => void>(() => undefined);

/** Show a toast in owner mode (replaces the one showing). */
export const useToast = () => useContext(ToastContext);

/**
 * Owner mode's toast (wraps the owner tabs, so it outlives the item that raised it when a list reloads): above the
 * tab bar, announced to screen readers.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [msg, setMsg] = useState<ToastMessage | null>(null);
  const [busy, setBusy] = useState(false);
  const show = useCallback((m: ToastMessage | null) => {
    setBusy(false);
    setMsg(m);
  }, []);
  useEffect(() => {
    if (!msg) return;
    const timer = setTimeout(() => setMsg(null), msg.ms ?? (msg.action ? UNDO_MS : 6_000));
    return () => clearTimeout(timer);
  }, [msg]);
  return (
    <ToastContext.Provider value={show}>
      <View style={{ flex: 1 }}>
        {children}
        {msg && (
          <View
            style={s.wrap}
            pointerEvents="box-none"
            accessibilityLiveRegion="polite"
            testID="owner-toast"
          >
            <View style={s.toast}>
              <Txt tone="onPrimary" style={{ flex: 1 }}>
                {msg.text}
              </Txt>
              {msg.action && (
                <Pressable
                  accessibilityRole="button"
                  disabled={busy}
                  onPress={async () => {
                    setBusy(true);
                    await msg.action?.run();
                  }}
                  style={({ pressed }) => [s.action, (pressed || busy) && { opacity: 0.7 }]}
                  testID="owner-toast-action"
                >
                  <Txt
                    weight="semibold"
                    tone="onPrimary"
                    style={{ textDecorationLine: "underline" }}
                  >
                    {msg.action.label}
                  </Txt>
                </Pressable>
              )}
            </View>
          </View>
        )}
      </View>
    </ToastContext.Provider>
  );
}

const s = StyleSheet.create({
  wrap: { position: "absolute", left: 12, right: 12, bottom: 80, alignItems: "center" },
  toast: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    maxWidth: 560,
    width: "100%",
    paddingLeft: 16,
    paddingRight: 4,
    paddingVertical: 6,
    borderRadius: tokens.radius.card,
    backgroundColor: color.ink,
  },
  action: { minHeight: 44, minWidth: 44, paddingHorizontal: 12, justifyContent: "center" },
});
