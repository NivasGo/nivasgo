import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { Pressable, View } from "react-native";
import { color, makeStyles, tokens } from "@/theme";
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
  const s = useS();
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

const useS = makeStyles((m) => ({
  // Above the owner tab bar (app/owner/_layout.tsx: m.tx(70) tall plus the safe area).
  wrap: { position: "absolute", left: m.md, right: m.md, bottom: m.tx(80), alignItems: "center" },
  toast: {
    flexDirection: "row",
    alignItems: "center",
    gap: m.sm,
    maxWidth: m.tx(560),
    width: "100%",
    paddingLeft: m.lg,
    paddingRight: m.xs,
    paddingVertical: m.sp(6),
    borderRadius: tokens.radius.card,
    backgroundColor: color.ink,
  },
  action: {
    minHeight: tokens.touchTarget,
    minWidth: tokens.touchTarget,
    paddingHorizontal: m.md,
    justifyContent: "center",
  },
}));
