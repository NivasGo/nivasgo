import {
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  Inter_700Bold,
} from "@expo-google-fonts/inter";
import {
  NotoSansTelugu_400Regular,
  NotoSansTelugu_600SemiBold,
} from "@expo-google-fonts/noto-sans-telugu";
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

SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const [loaded, error] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
    NotoSansTelugu_400Regular,
    NotoSansTelugu_600SemiBold,
  });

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
