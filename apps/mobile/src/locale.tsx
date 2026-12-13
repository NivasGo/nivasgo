import AsyncStorage from "@react-native-async-storage/async-storage";
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { defaultLocale, t, type Locale, type MessageKey } from "@nivasgo/i18n";
import { keepRefs } from "@/refs";

type LocaleContextValue = {
  locale: Locale;
  setLocale: (locale: Locale) => void;
  tr: (key: MessageKey, params?: Record<string, string | number>) => string;
};

const LocaleContext = createContext<LocaleContextValue | null>(null);
const LOCALE_KEY = "nivasgo.locale";

export function LocaleProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(defaultLocale);
  // The chosen language survives restarts (only "en" or "te" is stored).
  useEffect(() => {
    AsyncStorage.getItem(LOCALE_KEY).then((v) => (v === "en" || v === "te") && setLocaleState(v));
  }, []);
  const setLocale = (l: Locale) => {
    setLocaleState(l);
    void AsyncStorage.setItem(LOCALE_KEY, l);
  };
  const value = useMemo(
    () => ({
      locale,
      setLocale,
      tr: (key: MessageKey, params?: Record<string, string | number>) =>
        keepRefs(t(locale, key, params)),
    }),
    [locale],
  );
  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>;
}

export function useLocale(): LocaleContextValue {
  const value = useContext(LocaleContext);
  if (!value) throw new Error("useLocale must be used inside <LocaleProvider>");
  return value;
}
