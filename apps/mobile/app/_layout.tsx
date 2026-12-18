import { useFonts } from "expo-font";
import { Stack } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useEffect } from "react";
import { CityProvider } from "@/data";
import { LocaleProvider } from "@/locale";
import { OfflineProvider } from "@/offline";
import { PushProvider } from "@/push";
import { SessionProvider } from "@/session";
import { FONT_FILES } from "@/theme";

SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  // Hind and Baloo 2, Hind Guntur for Telugu, Noto Sans Devanagari for Hindi (OFL), self-hosted in assets/fonts.
  const [loaded, error] = useFonts(FONT_FILES);

  useEffect(() => {
    if (loaded || error) SplashScreen.hideAsync();
  }, [loaded, error]);

  if (!loaded && !error) return null;

  return (
    <LocaleProvider>
      <SessionProvider>
        <PushProvider>
          <OfflineProvider>
            <CityProvider>
              <StatusBar style="dark" />
              <Stack screenOptions={{ headerShown: false }} />
            </CityProvider>
          </OfflineProvider>
        </PushProvider>
      </SessionProvider>
    </LocaleProvider>
  );
}
